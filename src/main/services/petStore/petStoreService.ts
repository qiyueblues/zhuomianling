import { createHash, randomUUID } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { app } from "electron";
import type {
  PetStoreCachedPackage,
  PetStoreCoverResult,
  PetStoreDeleteCacheResult,
  PetStoreDownloadProgress,
  PetStoreDownloadResult,
  PetStoreItemSummary,
  PetStoreListRequest,
  PetStoreListResult,
  PetStoreModelTypeFilter,
  PetStoreStateSnapshot
} from "../../../shared/types/petStore";
import { PET_PACKAGE_LIMITS } from "../../../shared/validation/petPackage";
import {
  assertAllowedOssCoverUrl,
  assertAllowedOssPackageUrl,
  isAppVersionSupported,
  isValidPetStoreModelTypeFilter,
  isValidPetStoreSlug,
  isValidSha256Hex,
  normalizePetStoreModelFormat,
  normalizePetStoreModelType
} from "../../../shared/validation/petStore";
import { writeJsonFileAtomically } from "../config/durableJsonFile";
import { getLocalPetsRootPath } from "../config/petConfigPersistence";
import { beginPetPackageImport } from "../petPackage/petPackageImportService";
import { getPetStoreEndpoint, readBoundedFetchBytes } from "./petStoreEndpoint";
import { verifySignedStoreResponse } from "./petStoreSignature";

const LIST_TIMEOUT_MS = 12_000;
const TICKET_TIMEOUT_MS = 12_000;
const COVER_TIMEOUT_MS = 8_000;
const TELEMETRY_TIMEOUT_MS = 3_000;
const DOWNLOAD_STALL_TIMEOUT_MS = 60_000;
const MAX_LIST_BYTES = 512 * 1024;
const MAX_TICKET_BYTES = 16 * 1024;
const MAX_COVER_BYTES = 300 * 1024;
const MAX_COVER_CACHE_ENTRIES = 50;
const PROGRESS_THROTTLE_MS = 150;
const DOWNLOAD_MARKER_KIND = "zmling-store-download";
const CACHE_METADATA_KIND = "zmling-store-cache";
const STORE_CACHE_DIR_NAME = "store-cache";
const MAX_CACHED_PACKAGES = 6;
const MAX_CACHED_BYTES = 4 * 1024 ** 3;

interface StaticCatalogEntry {
  summary: PetStoreItemSummary;
  packageUrl: string;
  fileSha256: string;
  coverUrl?: string;
}

interface StoredCacheMetadata {
  kind: typeof CACHE_METADATA_KIND;
  slug: string;
  version: string;
  petName: string;
  fileSize: number;
  fileSha256: string;
  downloadedAt: string;
}

interface ActiveDownload {
  operationId: string;
  slug: string;
  petName?: string;
  version?: string;
  controller: AbortController;
  tempPath: string;
  markerPath: string;
  canceledByUser: boolean;
  latestProgress: PetStoreDownloadProgress;
}

const verifiedCoverUrls = new Map<string, string>();
const verifiedMinAppVersions = new Map<string, string>();
const knownPetMeta = new Map<string, { name: string; version: string }>();
const coverDataCache = new Map<string, string>();
const staticCatalogEntries = new Map<string, StaticCatalogEntry>();
const activeDownloads = new Map<number, ActiveDownload>();

function getStoreCacheRootPath(): string {
  return path.join(app.getPath("userData"), STORE_CACHE_DIR_NAME);
}

function getCacheFilePaths(slug: string): { archivePath: string; metaPath: string } {
  const root = getStoreCacheRootPath();
  return {
    archivePath: path.join(root, `${slug}.zmling`),
    metaPath: path.join(root, `${slug}.json`)
  };
}

function getCurrentAppVersion(): string {
  try {
    return typeof app?.getVersion === "function" ? app.getVersion() : "";
  } catch {
    return "";
  }
}

export function resetPetStoreServiceStateForTests(): void {
  verifiedCoverUrls.clear();
  verifiedMinAppVersions.clear();
  knownPetMeta.clear();
  coverDataCache.clear();
  staticCatalogEntries.clear();
  activeDownloads.clear();
}

function toPublicCachedPackage(meta: StoredCacheMetadata): PetStoreCachedPackage {
  return {
    slug: meta.slug,
    version: meta.version,
    petName: meta.petName,
    fileSize: meta.fileSize,
    downloadedAt: meta.downloadedAt
  };
}

async function assertContainedRegularFile(rootDir: string, filePath: string): Promise<fsSync.Stats> {
  const stat = await fs.lstat(filePath);
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error("本地缓存文件类型无效。");
  }
  const [realRoot, realTarget] = await Promise.all([fs.realpath(rootDir), fs.realpath(filePath)]);
  const rel = path.relative(realRoot, realTarget);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("本地缓存文件路径越界。");
  }
  return stat;
}

async function computeFileSha256(filePath: string): Promise<{ size: number; sha256: string }> {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of fsSync.createReadStream(filePath)) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.byteLength;
    hash.update(buf);
  }
  return { size, sha256: hash.digest("hex") };
}

async function readValidCacheMetadata(slug: string): Promise<StoredCacheMetadata | undefined> {
  if (!isValidPetStoreSlug(slug)) return undefined;
  const cacheRoot = getStoreCacheRootPath();
  const { archivePath, metaPath } = getCacheFilePaths(slug);
  try {
    const metaStat = await assertContainedRegularFile(cacheRoot, metaPath);
    if (metaStat.size <= 0 || metaStat.size > 4096) return undefined;
    const raw = JSON.parse(await fs.readFile(metaPath, "utf8")) as Record<string, unknown>;
    if (
      raw.kind !== CACHE_METADATA_KIND ||
      raw.slug !== slug ||
      typeof raw.version !== "string" ||
      !raw.version.trim() ||
      !isValidSha256Hex(raw.fileSha256)
    ) {
      return undefined;
    }
    const fileSize = Number(raw.fileSize);
    if (!Number.isSafeInteger(fileSize) || fileSize <= 0 || fileSize > PET_PACKAGE_LIMITS.maxArchiveBytes) {
      return undefined;
    }
    const archiveStat = await assertContainedRegularFile(cacheRoot, archivePath);
    if (archiveStat.size !== fileSize) {
      return undefined;
    }
    return {
      kind: CACHE_METADATA_KIND,
      slug,
      version: raw.version.trim().slice(0, 32),
      petName: typeof raw.petName === "string" && raw.petName.trim() ? raw.petName.trim().slice(0, 128) : slug,
      fileSize,
      fileSha256: raw.fileSha256,
      downloadedAt: typeof raw.downloadedAt === "string" && Number.isFinite(Date.parse(raw.downloadedAt))
        ? raw.downloadedAt
        : new Date(archiveStat.mtimeMs).toISOString()
    };
  } catch {
    return undefined;
  }
}

export async function listCachedOnlinePets(): Promise<PetStoreCachedPackage[]> {
  const cacheRoot = getStoreCacheRootPath();
  let entries: fsSync.Dirent[];
  try {
    entries = await fs.readdir(cacheRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const items: PetStoreCachedPackage[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.endsWith(".json") || entry.name.startsWith(".downloading-")) {
      continue;
    }
    const slug = entry.name.slice(0, -".json".length);
    if (!isValidPetStoreSlug(slug)) continue;
    const meta = await readValidCacheMetadata(slug);
    if (meta) items.push(toPublicCachedPackage(meta));
  }
  items.sort((a, b) => Date.parse(b.downloadedAt) - Date.parse(a.downloadedAt));
  return items;
}

async function removeCachePair(slug: string): Promise<boolean> {
  if (!isValidPetStoreSlug(slug)) return false;
  const { archivePath, metaPath } = getCacheFilePaths(slug);
  let removed = false;
  for (const target of [archivePath, metaPath]) {
    try {
      await fs.rm(target, { force: false });
      removed = true;
    } catch {
      // File may already be absent.
    }
  }
  return removed;
}

async function enforceStoreCacheLimits(protectedSlug?: string): Promise<void> {
  const cached = await listCachedOnlinePets();
  let totalBytes = cached.reduce((sum, item) => sum + item.fileSize, 0);
  const activeSlugs = new Set([...activeDownloads.values()].map((item) => item.slug));
  // cached is sorted newest-first; evict from the tail (oldest first).
  for (let i = cached.length - 1; i >= 0; i -= 1) {
    const remainingCount = i + 1;
    if (remainingCount <= MAX_CACHED_PACKAGES && totalBytes <= MAX_CACHED_BYTES) break;
    const candidate = cached[i];
    if (candidate.slug === protectedSlug || activeSlugs.has(candidate.slug)) continue;
    await removeCachePair(candidate.slug);
    totalBytes -= candidate.fileSize;
  }
}

export async function deleteCachedOnlinePet(slug?: string): Promise<PetStoreDeleteCacheResult> {
  if (slug !== undefined) {
    if (!isValidPetStoreSlug(slug)) {
      return { ok: false, deletedCount: 0, cachedPackages: await listCachedOnlinePets() };
    }
    const removed = await removeCachePair(slug);
    return {
      ok: true,
      deletedCount: removed ? 1 : 0,
      cachedPackages: await listCachedOnlinePets()
    };
  }
  const existing = await listCachedOnlinePets();
  let deletedCount = 0;
  for (const item of existing) {
    if (await removeCachePair(item.slug)) {
      deletedCount += 1;
    }
  }
  return {
    ok: true,
    deletedCount,
    cachedPackages: await listCachedOnlinePets()
  };
}

export async function getPetStoreState(ownerWebContentsId: number): Promise<PetStoreStateSnapshot> {
  const active = activeDownloads.get(ownerWebContentsId);
  const cachedPackages = await listCachedOnlinePets();
  return {
    ...(active ? { activeDownload: { ...active.latestProgress } } : {}),
    cachedPackages
  };
}

function boundedString(value: unknown, maxLen: number, fallback = ""): string {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, maxLen);
}

function parseCatalogItem(raw: unknown): {
  summary: PetStoreItemSummary;
  coverUrl?: string;
  packageUrl?: string;
  fileSha256?: string;
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("在线桌宠条目格式无效。");
  }
  const obj = raw as Record<string, unknown>;
  if (!isValidPetStoreSlug(obj.slug)) {
    throw new Error("在线桌宠标识无效。");
  }
  const name = boundedString(obj.name, 128);
  const version = boundedString(obj.version, 32);
  if (!name || !version) {
    throw new Error("在线桌宠条目缺少名称或版本。");
  }
  const fileSize = Number(obj.fileSize);
  if (!Number.isSafeInteger(fileSize) || fileSize <= 0 || fileSize > PET_PACKAGE_LIMITS.maxArchiveBytes) {
    throw new Error("在线桌宠包大小超出限制。");
  }
  const tags = Array.isArray(obj.tags)
    ? obj.tags
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .slice(0, 12)
        .map((item) => item.trim().slice(0, 32))
    : [];

  let coverUrl: string | undefined;
  if (typeof obj.coverUrl === "string" && obj.coverUrl.trim()) {
    coverUrl = assertAllowedOssCoverUrl(obj.coverUrl.trim());
  }

  let packageUrl: string | undefined;
  let fileSha256: string | undefined;
  if (typeof obj.packageUrl === "string" && obj.packageUrl.trim()) {
    packageUrl = assertAllowedOssPackageUrl(obj.packageUrl.trim(), true);
  }
  if (obj.fileSha256 !== undefined) {
    if (!isValidSha256Hex(obj.fileSha256)) {
      throw new Error("在线桌宠包校验哈希无效。");
    }
    fileSha256 = obj.fileSha256;
  }

  const modelType = normalizePetStoreModelType(obj.modelType);
  const modelFormat = normalizePetStoreModelFormat(obj.modelFormat, modelType);

  const summary: PetStoreItemSummary = {
    slug: obj.slug,
    name,
    version,
    summary: boundedString(obj.summary, 300),
    description: boundedString(obj.description, 8000),
    author: boundedString(obj.author, 64, "匿名"),
    licenseNote: boundedString(obj.licenseNote, 128),
    tags,
    modelType,
    ...(modelFormat ? { modelFormat } : {}),
    fileSize,
    requiresAi: Boolean(obj.requiresAi),
    requiresGptSoVits: Boolean(obj.requiresGptSoVits),
    hasCustomTheme: Boolean(obj.hasCustomTheme),
    minAppVersion: boundedString(obj.minAppVersion, 32, "0.0.0"),
    downloadCount: Number.isFinite(Number(obj.downloadCount)) ? Math.max(0, Math.floor(Number(obj.downloadCount))) : 0,
    hasCover: Boolean(coverUrl),
    updatedAt: boundedString(obj.updatedAt, 64)
  };
  return { summary, coverUrl, packageUrl, fileSha256 };
}

function setCoverCacheEntry(coverUrl: string, dataUrl: string): void {
  if (coverDataCache.has(coverUrl)) {
    coverDataCache.delete(coverUrl);
  }
  coverDataCache.set(coverUrl, dataUrl);
  if (coverDataCache.size > MAX_COVER_CACHE_ENTRIES) {
    const oldest = coverDataCache.keys().next().value;
    if (oldest !== undefined) coverDataCache.delete(oldest);
  }
}

export async function listOnlinePets(
  request: PetStoreListRequest = {},
  options?: { fetchImpl?: typeof fetch; nowMs?: () => number }
): Promise<PetStoreListResult> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const appVersion = getCurrentAppVersion();
  const q = boundedString(request.q, 64);
  const tag = boundedString(request.tag, 32);
  const rawModelType = typeof request.modelType === "string" ? request.modelType.trim().toLowerCase() : "";
  const modelType: PetStoreModelTypeFilter = isValidPetStoreModelTypeFilter(rawModelType) ? rawModelType : "";
  const sort = request.sort === "latest" ? "latest" : "popular";
  const page = Number.isInteger(request.page) ? Math.max(1, Math.min(100, request.page!)) : 1;
  const pageSize = Number.isInteger(request.pageSize) ? Math.max(1, Math.min(50, request.pageSize!)) : 20;

  try {
    const endpoint = await getPetStoreEndpoint({
      forceRefresh: Boolean(request.refresh),
      fetchImpl,
      nowMs: options?.nowMs
    });

    if (endpoint.mode === "disabled") {
      return {
        ok: true,
        mode: "disabled",
        appVersion,
        notice: endpoint.notice ?? "在线桌宠库暂时维护中。",
        total: 0,
        page: 1,
        pageSize,
        items: []
      };
    }

    if (endpoint.mode === "server") {
      const apiBase = endpoint.server!.apiBase;
      const params = new URLSearchParams({
        q,
        tag,
        sort,
        page: String(page),
        pageSize: String(pageSize)
      });
      if (modelType) {
        params.set("modelType", modelType);
      }
      const response = await fetchImpl(`${apiBase}/api/v1/pet-store/items?${params.toString()}`, {
        method: "GET",
        redirect: "error",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(LIST_TIMEOUT_MS)
      });
      const rawBody = await readBoundedFetchBytes(response, MAX_LIST_BYTES, "在线桌宠列表超出大小限制。");
      if (!response.ok) {
        const msg = tryReadServerMessage(rawBody) ?? `获取在线桌宠列表失败（HTTP ${response.status}）。`;
        return { ok: false, mode: "server", message: msg, total: 0, page, pageSize, items: [] };
      }

      verifySignedStoreResponse({
        method: "GET",
        path: "/api/v1/pet-store/items",
        keyId: response.headers.get("X-Zml-Key-Id"),
        timestamp: response.headers.get("X-Zml-Timestamp"),
        signature: response.headers.get("X-Zml-Signature"),
        rawBody,
        nowMs: options?.nowMs?.()
      });

      const parsed = JSON.parse(rawBody.toString("utf8")) as {
        query?: { q?: unknown; tag?: unknown; modelType?: unknown; sort?: unknown; page?: unknown; pageSize?: unknown };
        total?: unknown;
        items?: unknown[];
      };
      if (parsed.query !== undefined) {
        if (
          !parsed.query ||
          typeof parsed.query !== "object" ||
          parsed.query.q !== q ||
          parsed.query.tag !== tag ||
          (parsed.query.modelType !== undefined && parsed.query.modelType !== modelType) ||
          parsed.query.sort !== sort ||
          parsed.query.page !== page ||
          parsed.query.pageSize !== pageSize
        ) {
          throw new Error("在线桌宠列表查询回显不一致。");
        }
      }
      const rawItems = Array.isArray(parsed.items) ? parsed.items.slice(0, 50) : [];
      const items: PetStoreItemSummary[] = [];
      for (const rawItem of rawItems) {
        const item = parseCatalogItem(rawItem);
        verifiedMinAppVersions.set(item.summary.slug, item.summary.minAppVersion);
        knownPetMeta.set(item.summary.slug, { name: item.summary.name, version: item.summary.version });
        if (item.coverUrl) {
          verifiedCoverUrls.set(item.summary.slug, item.coverUrl);
        } else {
          verifiedCoverUrls.delete(item.summary.slug);
        }
        items.push(item.summary);
      }
      const total = Number.isSafeInteger(parsed.total) && (parsed.total as number) >= 0
        ? (parsed.total as number)
        : items.length;
      return { ok: true, mode: "server", appVersion, total, page, pageSize, items };
    }

    // Fallback static-oss mode (zero-server fallback)
    const catalogUrl = endpoint.staticCatalog!.url;
    const response = await fetchImpl(catalogUrl, {
      method: "GET",
      redirect: "error",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(LIST_TIMEOUT_MS)
    });
    if (!response.ok) {
      return {
        ok: false,
        mode: "static-oss",
        message: `无法加载静态桌宠清单（HTTP ${response.status}）。`,
        total: 0,
        page,
        pageSize,
        items: []
      };
    }
    const rawBody = await readBoundedFetchBytes(response, MAX_LIST_BYTES, "静态桌宠清单超出大小限制。");
    const parsed = JSON.parse(rawBody.toString("utf8")) as { items?: unknown[] };
    const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
    const entries: StaticCatalogEntry[] = [];
    staticCatalogEntries.clear();
    for (const rawItem of rawItems) {
      const parsedItem = parseCatalogItem(rawItem);
      if (!parsedItem.packageUrl || !parsedItem.fileSha256) {
        throw new Error("静态桌宠清单缺少下载信息。");
      }
      const entry: StaticCatalogEntry = {
        summary: parsedItem.summary,
        packageUrl: parsedItem.packageUrl,
        fileSha256: parsedItem.fileSha256,
        coverUrl: parsedItem.coverUrl
      };
      staticCatalogEntries.set(entry.summary.slug, entry);
      verifiedMinAppVersions.set(entry.summary.slug, entry.summary.minAppVersion);
      knownPetMeta.set(entry.summary.slug, { name: entry.summary.name, version: entry.summary.version });
      if (entry.coverUrl) {
        verifiedCoverUrls.set(entry.summary.slug, entry.coverUrl);
      } else {
        verifiedCoverUrls.delete(entry.summary.slug);
      }
      entries.push(entry);
    }

    const qLower = q.toLowerCase();
    const tagLower = tag.toLowerCase();
    const filtered = entries
      .map((entry) => entry.summary)
      .filter((item) => {
        if (qLower) {
          const hay = `${item.name}\n${item.summary}\n${item.author}\n${item.modelType}\n${item.modelFormat ?? ""}\n${item.tags.join("\n")}`.toLowerCase();
          if (!hay.includes(qLower)) return false;
        }
        if (tagLower && !item.tags.some((t) => t.toLowerCase() === tagLower)) return false;
        if (modelType === "3d") {
          if (item.modelType !== "vrm" && item.modelType !== "glb") return false;
        } else if (modelType && item.modelType !== modelType) {
          return false;
        }
        return true;
      })
      .sort((a, b) =>
        sort === "latest"
          ? Date.parse(b.updatedAt || "0") - Date.parse(a.updatedAt || "0")
          : b.downloadCount - a.downloadCount
      );
    const start = (page - 1) * pageSize;
    return {
      ok: true,
      mode: "static-oss",
      appVersion,
      total: filtered.length,
      page,
      pageSize,
      items: filtered.slice(start, start + pageSize)
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "加载在线桌宠库失败。",
      total: 0,
      page,
      pageSize,
      items: []
    };
  }
}

export async function getOnlinePetCover(
  slug: string,
  options?: { fetchImpl?: typeof fetch }
): Promise<PetStoreCoverResult> {
  if (!isValidPetStoreSlug(slug)) {
    return { ok: false };
  }
  const coverUrl = verifiedCoverUrls.get(slug);
  if (!coverUrl) {
    return { ok: false };
  }
  const cached = coverDataCache.get(coverUrl);
  if (cached) {
    setCoverCacheEntry(coverUrl, cached);
    return { ok: true, dataUrl: cached };
  }

  try {
    const safeUrl = assertAllowedOssCoverUrl(coverUrl);
    const fetchImpl = options?.fetchImpl ?? fetch;
    const response = await fetchImpl(safeUrl, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(COVER_TIMEOUT_MS)
    });
    if (!response.ok) return { ok: false };
    const contentType = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!["image/webp", "image/png", "image/jpeg"].includes(contentType)) {
      return { ok: false };
    }
    const bytes = await readBoundedFetchBytes(response, MAX_COVER_BYTES, "封面图片超出大小限制。");
    if (bytes.length === 0) return { ok: false };
    const dataUrl = `data:${contentType};base64,${bytes.toString("base64")}`;
    setCoverCacheEntry(safeUrl, dataUrl);
    return { ok: true, dataUrl };
  } catch {
    return { ok: false };
  }
}

export async function downloadOnlinePet(
  slug: string,
  ownerWebContentsId: number,
  onProgress: (progress: PetStoreDownloadProgress) => void,
  options?: {
    fetchImpl?: typeof fetch;
    nowMs?: () => number;
  }
): Promise<PetStoreDownloadResult> {
  if (!isValidPetStoreSlug(slug)) {
    return { ok: false, message: "无效的桌宠标识。" };
  }
  const currentAppVersion = getCurrentAppVersion();
  const knownMinVersion = verifiedMinAppVersions.get(slug);
  if (knownMinVersion && !isAppVersionSupported(currentAppVersion, knownMinVersion)) {
    return {
      ok: false,
      message: `该桌宠需要桌面灵 v${knownMinVersion} 及以上版本，请先更新应用。`
    };
  }
  if (activeDownloads.has(ownerWebContentsId)) {
    return { ok: false, message: "当前已有在线桌宠正在下载，请先完成或取消。" };
  }

  const knownMeta = knownPetMeta.get(slug);
  if (knownMeta) {
    const existingCache = await readValidCacheMetadata(slug);
    if (existingCache && existingCache.version === knownMeta.version) {
      const { archivePath } = getCacheFilePaths(slug);
      try {
        const verified = await computeFileSha256(archivePath);
        if (verified.size === existingCache.fileSize && verified.sha256 === existingCache.fileSha256) {
          const cached = toPublicCachedPackage(existingCache);
          onProgress({
            operationId: randomUUID(),
            slug,
            petName: cached.petName,
            version: cached.version,
            stage: "done",
            downloadedBytes: cached.fileSize,
            totalBytes: cached.fileSize,
            percent: 1,
            status: "success"
          });
          return {
            ok: true,
            message: "该桌宠已下载到本地，可点击「立即安装」。",
            cached
          };
        }
      } catch {
        // Fall through to re-download if cached archive could not be verified.
      }
      await removeCachePair(slug);
    }
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const operationId = randomUUID();
  const controller = new AbortController();
  const cacheRoot = getStoreCacheRootPath();
  const tempPath = path.join(cacheRoot, `.downloading-${operationId}.zmling`);
  const markerPath = path.join(cacheRoot, `.downloading-${operationId}.json`);
  const initialProgress: PetStoreDownloadProgress = {
    operationId,
    slug,
    petName: knownMeta?.name,
    version: knownMeta?.version,
    stage: "ticket",
    downloadedBytes: 0,
    totalBytes: 0,
    status: "running"
  };

  const active: ActiveDownload = {
    operationId,
    slug,
    petName: knownMeta?.name,
    version: knownMeta?.version,
    controller,
    tempPath,
    markerPath,
    canceledByUser: false,
    latestProgress: initialProgress
  };
  activeDownloads.set(ownerWebContentsId, active);

  const emitProgress = (patch: Omit<PetStoreDownloadProgress, "operationId" | "slug" | "petName" | "version">): void => {
    const next: PetStoreDownloadProgress = {
      operationId,
      slug,
      petName: active.petName,
      version: active.version,
      ...patch
    };
    active.latestProgress = next;
    onProgress(next);
  };

  let stallTimer: NodeJS.Timeout | undefined;
  let stalled = false;
  let movedToCache = false;
  const resetStallTimer = (): void => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      stalled = true;
      controller.abort();
    }, DOWNLOAD_STALL_TIMEOUT_MS);
  };

  try {
    emitProgress({ stage: "ticket", downloadedBytes: 0, totalBytes: 0, status: "running" });
    const endpoint = await getPetStoreEndpoint({ fetchImpl, nowMs: options?.nowMs });
    if (endpoint.mode === "disabled") {
      throw new Error(endpoint.notice ?? "在线桌宠库暂时维护中。");
    }

    let downloadUrl: string;
    let expectedSize: number;
    let expectedSha256: string;
    let version: string;

    if (endpoint.mode === "server") {
      const ticketPath = `/api/v1/pet-store/items/${slug}/ticket`;
      const ticketRes = await fetchImpl(`${endpoint.server!.apiBase}${ticketPath}`, {
        method: "POST",
        redirect: "error",
        headers: { Accept: "application/json" },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(TICKET_TIMEOUT_MS)])
      });
      const rawTicket = await readBoundedFetchBytes(ticketRes, MAX_TICKET_BYTES, "下载票据超出大小限制。");
      if (!ticketRes.ok) {
        throw new Error(tryReadServerMessage(rawTicket) ?? `申请下载票据失败（HTTP ${ticketRes.status}）。`);
      }
      verifySignedStoreResponse({
        method: "POST",
        path: ticketPath,
        keyId: ticketRes.headers.get("X-Zml-Key-Id"),
        timestamp: ticketRes.headers.get("X-Zml-Timestamp"),
        signature: ticketRes.headers.get("X-Zml-Signature"),
        rawBody: rawTicket,
        nowMs: options?.nowMs?.()
      });

      const ticket = JSON.parse(rawTicket.toString("utf8")) as Record<string, unknown>;
      if (ticket.slug !== slug) {
        throw new Error("下载票据返回的桌宠标识不匹配。");
      }
      downloadUrl = assertAllowedOssPackageUrl(String(ticket.downloadUrl ?? ""), false);
      expectedSize = Number(ticket.fileSize);
      expectedSha256 = String(ticket.fileSha256 ?? "");
      version = boundedString(ticket.version, 32, "1.0.0");
    } else {
      const staticEntry = staticCatalogEntries.get(slug);
      if (!staticEntry) {
        throw new Error("未在静态桌宠清单中找到该桌宠，请刷新列表后重试。");
      }
      if (!isAppVersionSupported(currentAppVersion, staticEntry.summary.minAppVersion)) {
        throw new Error(`该桌宠需要桌面灵 v${staticEntry.summary.minAppVersion} 及以上版本，请先更新应用。`);
      }
      downloadUrl = assertAllowedOssPackageUrl(staticEntry.packageUrl, true);
      expectedSize = staticEntry.summary.fileSize;
      expectedSha256 = staticEntry.fileSha256;
      version = staticEntry.summary.version;
      active.petName = active.petName ?? staticEntry.summary.name;
    }

    active.version = version;

    if (!Number.isSafeInteger(expectedSize) || expectedSize <= 0 || expectedSize > PET_PACKAGE_LIMITS.maxArchiveBytes) {
      throw new Error("桌宠包声明大小超出限制。");
    }
    if (!isValidSha256Hex(expectedSha256)) {
      throw new Error("桌宠包校验哈希无效。");
    }

    await fs.mkdir(cacheRoot, { recursive: true });
    await writeJsonFileAtomically(markerPath, { kind: DOWNLOAD_MARKER_KIND, operationId });

    resetStallTimer();
    const pkgRes = await fetchImpl(downloadUrl, {
      method: "GET",
      redirect: "error",
      signal: controller.signal
    });
    if (!pkgRes.ok || !pkgRes.body) {
      throw new Error(`下载桌宠包失败（HTTP ${pkgRes.status}）。`);
    }

    const declaredLength = Number(pkgRes.headers.get("content-length") ?? "0");
    if (Number.isFinite(declaredLength) && declaredLength > 0 && declaredLength !== expectedSize) {
      throw new Error("桌宠包实际大小与清单不一致。");
    }

    const output = fsSync.createWriteStream(tempPath, { flags: "wx", mode: 0o600 });
    const hash = createHash("sha256");
    let downloadedBytes = 0;
    const startedAt = Date.now();
    let lastProgressAt = 0;

    const reader = pkgRes.body.getReader();
    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const fail = (err: unknown): void => {
          if (settled) return;
          settled = true;
          output.destroy();
          reject(err);
        };
        output.once("error", fail);

        const pump = async (): Promise<void> => {
          try {
            while (true) {
              if (controller.signal.aborted) {
                throw Object.assign(new Error("下载已取消。"), { name: "AbortError" });
              }
              const { done, value } = await reader.read();
              if (done) break;
              if (!value || value.byteLength === 0) continue;
              resetStallTimer();
              downloadedBytes += value.byteLength;
              if (downloadedBytes > expectedSize || downloadedBytes > PET_PACKAGE_LIMITS.maxArchiveBytes) {
                throw new Error("桌宠包下载大小超出声明限制。");
              }
              hash.update(value);
              const canContinue = output.write(value);
              if (!canContinue) {
                await new Promise<void>((drainResolve, drainReject) => {
                  const onDrain = (): void => {
                    output.off("error", onErr);
                    drainResolve();
                  };
                  const onErr = (err: Error): void => {
                    output.off("drain", onDrain);
                    drainReject(err);
                  };
                  output.once("drain", onDrain);
                  output.once("error", onErr);
                });
              }

              const now = Date.now();
              if (now - lastProgressAt >= PROGRESS_THROTTLE_MS || downloadedBytes === expectedSize) {
                lastProgressAt = now;
                const elapsedSec = Math.max(0.05, (now - startedAt) / 1000);
                emitProgress({
                  stage: "downloading",
                  downloadedBytes,
                  totalBytes: expectedSize,
                  percent: Math.min(1, downloadedBytes / expectedSize),
                  bytesPerSecond: Math.round(downloadedBytes / elapsedSec),
                  status: "running"
                });
              }
            }
            output.once("finish", () => {
              if (!settled) {
                settled = true;
                resolve();
              }
            });
            output.end();
          } catch (err) {
            fail(err);
          }
        };
        void pump();
      });
    } finally {
      reader.releaseLock();
    }

    if (stallTimer) {
      clearTimeout(stallTimer);
      stallTimer = undefined;
    }

    emitProgress({
      stage: "verifying",
      downloadedBytes,
      totalBytes: expectedSize,
      percent: 1,
      status: "running"
    });
    const actualSha256 = hash.digest("hex");
    if (downloadedBytes !== expectedSize || actualSha256 !== expectedSha256) {
      throw new Error("桌宠包 SHA-256 校验失败，已丢弃文件。");
    }

    const { archivePath, metaPath } = getCacheFilePaths(slug);
    try {
      await fs.rename(tempPath, archivePath);
    } catch {
      await fs.rm(archivePath, { force: true }).catch(() => undefined);
      await fs.rename(tempPath, archivePath);
    }
    movedToCache = true;

    const meta: StoredCacheMetadata = {
      kind: CACHE_METADATA_KIND,
      slug,
      version,
      petName: active.petName ?? slug,
      fileSize: expectedSize,
      fileSha256: expectedSha256,
      downloadedAt: new Date(options?.nowMs?.() ?? Date.now()).toISOString()
    };
    await writeJsonFileAtomically(metaPath, meta);
    await enforceStoreCacheLimits(slug);

    const cached = toPublicCachedPackage(meta);
    emitProgress({
      stage: "done",
      downloadedBytes: expectedSize,
      totalBytes: expectedSize,
      percent: 1,
      status: "success"
    });
    return {
      ok: true,
      message: "下载完成，可点击「立即安装」。",
      cached
    };
  } catch (error) {
    const isAbort = active.canceledByUser || controller.signal.aborted || (error as Error)?.name === "AbortError";
    const canceled = isAbort && !stalled;
    const message = stalled
      ? "下载长时间无响应，已自动停止，请稍后重试。"
      : canceled
        ? "已取消下载。"
        : error instanceof Error
          ? error.message
          : "下载桌宠包失败。";
    emitProgress({
      stage: canceled ? "canceled" : "failed",
      downloadedBytes: 0,
      totalBytes: 0,
      status: canceled ? "canceled" : "failed",
      message
    });
    return { ok: false, canceled, message };
  } finally {
    if (stallTimer) clearTimeout(stallTimer);
    activeDownloads.delete(ownerWebContentsId);
    if (!movedToCache) {
      await fs.rm(tempPath, { force: true }).catch(() => undefined);
    }
    await fs.rm(markerPath, { force: true }).catch(() => undefined);
  }
}

export async function installCachedOnlinePet(
  slug: string,
  ownerWebContentsId: number,
  options?: {
    beginImport?: typeof beginPetPackageImport;
  }
): Promise<PetStoreDownloadResult> {
  if (!isValidPetStoreSlug(slug)) {
    return { ok: false, message: "无效的桌宠标识。" };
  }
  const active = activeDownloads.get(ownerWebContentsId);
  if (active && active.slug === slug) {
    return { ok: false, message: "该桌宠正在下载中，请等待完成后再安装。" };
  }
  const currentAppVersion = getCurrentAppVersion();
  const knownMinVersion = verifiedMinAppVersions.get(slug);
  if (knownMinVersion && !isAppVersionSupported(currentAppVersion, knownMinVersion)) {
    return {
      ok: false,
      message: `该桌宠需要桌面灵 v${knownMinVersion} 及以上版本，请先更新应用。`
    };
  }

  const meta = await readValidCacheMetadata(slug);
  if (!meta) {
    await removeCachePair(slug);
    return { ok: false, message: "未找到有效的本地缓存文件，请重新下载。" };
  }

  const { archivePath } = getCacheFilePaths(slug);
  try {
    const verified = await computeFileSha256(archivePath);
    if (verified.size !== meta.fileSize || verified.sha256 !== meta.fileSha256) {
      await removeCachePair(slug);
      return { ok: false, message: "本地缓存文件校验失败，已清理，请重新下载。" };
    }
  } catch {
    await removeCachePair(slug);
    return { ok: false, message: "读取本地缓存文件失败，请重新下载。" };
  }

  const beginImport = options?.beginImport ?? beginPetPackageImport;
  const importResult = await beginImport(archivePath, ownerWebContentsId, {
    displayPackageName: `${meta.slug}-${meta.version}.zmling`,
    storeSlug: meta.slug
  });
  if (!importResult.ok) {
    return {
      ok: false,
      canceled: importResult.canceled,
      message: importResult.message
    };
  }
  return {
    ok: true,
    message: importResult.message,
    cached: toPublicCachedPackage(meta),
    importResult
  };
}

export async function downloadAndBeginOnlinePetImport(
  slug: string,
  ownerWebContentsId: number,
  onProgress: (progress: PetStoreDownloadProgress) => void,
  options?: {
    fetchImpl?: typeof fetch;
    nowMs?: () => number;
    beginImport?: typeof beginPetPackageImport;
  }
): Promise<PetStoreDownloadResult> {
  const downloadResult = await downloadOnlinePet(slug, ownerWebContentsId, onProgress, options);
  if (!downloadResult.ok) {
    return downloadResult;
  }
  return installCachedOnlinePet(slug, ownerWebContentsId, { beginImport: options?.beginImport });
}

export function cancelOnlinePetDownload(ownerWebContentsId: number, operationId?: string): { ok: boolean } {
  const active = activeDownloads.get(ownerWebContentsId);
  if (!active) return { ok: false };
  if (operationId && active.operationId !== operationId) return { ok: false };
  active.canceledByUser = true;
  active.controller.abort();
  return { ok: true };
}

export async function reportOnlinePetDownloaded(
  slug: string,
  options?: { fetchImpl?: typeof fetch }
): Promise<void> {
  if (!isValidPetStoreSlug(slug)) return;
  try {
    const endpoint = await getPetStoreEndpoint({ fetchImpl: options?.fetchImpl });
    if (endpoint.mode !== "server" || !endpoint.server?.apiBase) return;
    const fetchImpl = options?.fetchImpl ?? fetch;
    await fetchImpl(`${endpoint.server.apiBase}/api/v1/pet-store/items/${slug}/downloaded`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(TELEMETRY_TIMEOUT_MS)
    });
  } catch {
    // Best-effort completion receipt.
  }
}

async function cleanupInterruptedDownloadsInDir(rootDir: string): Promise<void> {
  let entries: fsSync.Dirent[];
  try {
    entries = await fs.readdir(rootDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink()) continue;
    const match = entry.name.match(/^\.downloading-([0-9a-f-]{36})\.json$/i);
    if (!match) continue;
    const operationId = match[1];
    const markerFile = path.join(rootDir, entry.name);
    try {
      const stat = await fs.stat(markerFile);
      if (stat.size > 1024) continue;
      const parsed = JSON.parse(await fs.readFile(markerFile, "utf8")) as Record<string, unknown>;
      if (parsed.kind === DOWNLOAD_MARKER_KIND && parsed.operationId === operationId) {
        await fs.rm(path.join(rootDir, `.downloading-${operationId}.zmling`), { force: true });
        await fs.rm(markerFile, { force: true });
      }
    } catch {
      // Preserve unknown files untouched.
    }
  }
}

export async function cleanupInterruptedPetStoreDownloads(): Promise<void> {
  await cleanupInterruptedDownloadsInDir(getStoreCacheRootPath());
  await cleanupInterruptedDownloadsInDir(getLocalPetsRootPath());
}

export async function shutdownPetStoreDownloads(): Promise<void> {
  const active = [...activeDownloads.values()];
  for (const item of active) {
    item.canceledByUser = true;
    item.controller.abort();
  }
  await Promise.all(
    active.flatMap((item) => [
      fs.rm(item.tempPath, { force: true }).catch(() => undefined),
      fs.rm(item.markerPath, { force: true }).catch(() => undefined)
    ])
  );
  activeDownloads.clear();
}

function tryReadServerMessage(rawBody: Buffer): string | undefined {
  if (rawBody.length === 0 || rawBody.length > 4096) return undefined;
  try {
    const obj = JSON.parse(rawBody.toString("utf8")) as { message?: unknown };
    return typeof obj?.message === "string" && obj.message.trim() ? obj.message.trim().slice(0, 200) : undefined;
  } catch {
    return undefined;
  }
}
