import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import yauzl from "yauzl";

export const MEMORY_SITE_PACKAGES_ARCHIVE_NAME = "site-packages.zip";
export const MEMORY_SITE_PACKAGES_BUNDLE_FILE = "site-packages.bundle.json";
export const MEMORY_RUNTIME_MANIFEST_FILE = "runtime-manifest.json";
export const MEMORY_RUNTIME_READY_FILE = ".ready.json";
export const REQUIRED_SITE_PACKAGE_FILES = [
  "memu/__init__.py",
  "onnxruntime/__init__.py",
  "tokenizers/__init__.py",
  "numpy/__init__.py",
  "onnxruntime/ThirdPartyNotices.txt"
] as const;

const sitePackagesPrefix = "site-packages/";
const maxBundleFileBytes = 8 * 1024;
const maxReadyFileBytes = 4 * 1024;
const maxManifestFileBytes = 16 * 1024 * 1024;
const maxRuntimeBytes = 250 * 1024 * 1024;
const maxRuntimeFiles = 8_000;
const smallEntryBufferLimitBytes = 256 * 1024;
const sha256HexPattern = /^[0-9a-f]{64}$/;
const cacheDirPattern = /^sp-[0-9a-f]{16}$/;
const stagingDirPattern = /^\.tmp-[0-9a-f]{8}$/;
const staleDirPattern = /^\.stale-[0-9a-f]{8}$/;
const transientWindowsFsCodes = new Set(["EPERM", "EACCES", "EBUSY"]);
const renameRetryDelaysMs = [100, 200, 400, 600, 1000, 1500, 2000, 2500, 3000, 4000] as const;
const forbiddenSegments = new Set(["pets", "pending", "dead-letter", "wheelhouse", "__pycache__", ".git"]);

const allowedBundleKeys = new Set([
  "schemaVersion",
  "assetId",
  "archiveName",
  "compression",
  "manifestSha256",
  "sitePackagesSha256",
  "archiveBytes",
  "archiveSha256",
  "fileCount",
  "totalBytes"
]);

const allowedReadyKeys = new Set([
  "schemaVersion",
  "assetId",
  "sitePackagesSha256",
  "archiveSha256",
  "archiveBytes",
  "fileCount",
  "totalBytes"
]);

export interface MemorySitePackagesBundleMetadata {
  schemaVersion: 1;
  assetId: string;
  archiveName: typeof MEMORY_SITE_PACKAGES_ARCHIVE_NAME;
  compression: "store";
  manifestSha256: string;
  sitePackagesSha256: string;
  archiveBytes: number;
  archiveSha256: string;
  fileCount: number;
  totalBytes: number;
}

interface ManifestFileEntry {
  bytes: number;
  sha256: string;
}

interface ReadyCacheMarker {
  schemaVersion: 1;
  assetId: string;
  sitePackagesSha256: string;
  archiveSha256: string;
  archiveBytes: number;
  fileCount: number;
  totalBytes: number;
}

export interface MemoryRuntimeCacheOptions {
  requiredFiles?: readonly string[];
}

function compareCodePoints(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isErrnoWithCode(error: unknown, code: string): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === code;
}

function isTransientWindowsFsError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === "string" && transientWindowsFsCodes.has(code);
}

function assertContainedPath(rootPath: string, targetPath: string, message: string): void {
  const relativePath = path.relative(path.resolve(rootPath), path.resolve(targetPath));
  if (
    !relativePath ||
    relativePath === ".." ||
    relativePath.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativePath)
  ) {
    throw new Error(message);
  }
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new Error("Memory runtime preparation was aborted.");
  }
}

function delayAbortable(ms: number, signal: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Memory runtime preparation was aborted."));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function renameWithRetry(source: string, destination: string, signal: AbortSignal): Promise<void> {
  let attempt = 0;
  for (;;) {
    throwIfAborted(signal);
    try {
      await fs.rename(source, destination);
      return;
    } catch (error) {
      if (!isTransientWindowsFsError(error) || attempt >= renameRetryDelaysMs.length) {
        throw error;
      }
      await delayAbortable(renameRetryDelaysMs[attempt], signal);
      attempt += 1;
    }
  }
}

async function isNonSymlinkEntry(target: string, kind: "file" | "directory"): Promise<boolean> {
  try {
    const stat = await fs.lstat(target);
    return !stat.isSymbolicLink() && (kind === "file" ? stat.isFile() : stat.isDirectory());
  } catch {
    return false;
  }
}

export function resolveDefaultMemoryRuntimeCacheRoot(options: {
  localAppData?: string;
  homeDirectory: string;
}): string {
  const localAppData = options.localAppData?.trim();
  const baseDirectory = localAppData && path.isAbsolute(localAppData)
    ? path.resolve(localAppData)
    : path.resolve(options.homeDirectory, "AppData", "Local");
  return path.join(baseDirectory, "zhuomianling", "memory-runtime");
}

export function validateRelativeArchiveEntryName(fileName: string): string[] {
  if (
    !fileName ||
    fileName.length > 512 ||
    fileName.includes("\\") ||
    fileName.includes(":") ||
    fileName.startsWith("/") ||
    fileName.endsWith("/") ||
    /[\x00-\x1f\x7f]/.test(fileName)
  ) {
    throw new Error(`Unsafe memory runtime archive entry name: ${fileName}`);
  }
  const segments = fileName.split("/");
  for (const segment of segments) {
    if (!segment || segment === "." || segment === ".." || forbiddenSegments.has(segment.toLowerCase())) {
      throw new Error(`Unsafe memory runtime archive entry segment: ${fileName}`);
    }
  }
  return segments;
}

export function computeSitePackagesSha256(
  entries: Map<string, ManifestFileEntry>
): { fileCount: number; totalBytes: number; sitePackagesSha256: string } {
  const names = [...entries.keys()].sort(compareCodePoints);
  const hash = createHash("sha256");
  let totalBytes = 0;
  for (const name of names) {
    const details = entries.get(name)!;
    totalBytes += details.bytes;
    hash.update(`${name}\0${details.bytes}\0${details.sha256}\n`, "utf8");
  }
  return {
    fileCount: names.length,
    totalBytes,
    sitePackagesSha256: hash.digest("hex")
  };
}

async function readAndValidateBundle(bundlePath: string): Promise<MemorySitePackagesBundleMetadata> {
  const stat = await fs.lstat(bundlePath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > maxBundleFileBytes) {
    throw new Error("Packaged memory site-packages bundle metadata is missing or unsafe.");
  }
  const parsed: unknown = JSON.parse(await fs.readFile(bundlePath, "utf8"));
  if (!isRecord(parsed) || Object.keys(parsed).some((key) => !allowedBundleKeys.has(key))) {
    throw new Error("Packaged memory site-packages bundle metadata has invalid fields.");
  }
  if (
    parsed.schemaVersion !== 1 ||
    typeof parsed.assetId !== "string" ||
    !parsed.assetId ||
    parsed.assetId.length > 128 ||
    parsed.archiveName !== MEMORY_SITE_PACKAGES_ARCHIVE_NAME ||
    parsed.compression !== "store" ||
    typeof parsed.manifestSha256 !== "string" ||
    !sha256HexPattern.test(parsed.manifestSha256) ||
    typeof parsed.sitePackagesSha256 !== "string" ||
    !sha256HexPattern.test(parsed.sitePackagesSha256) ||
    typeof parsed.archiveSha256 !== "string" ||
    !sha256HexPattern.test(parsed.archiveSha256) ||
    typeof parsed.archiveBytes !== "number" ||
    !Number.isSafeInteger(parsed.archiveBytes) ||
    parsed.archiveBytes <= 0 ||
    parsed.archiveBytes > maxRuntimeBytes ||
    typeof parsed.fileCount !== "number" ||
    !Number.isSafeInteger(parsed.fileCount) ||
    parsed.fileCount <= 0 ||
    parsed.fileCount > maxRuntimeFiles ||
    typeof parsed.totalBytes !== "number" ||
    !Number.isSafeInteger(parsed.totalBytes) ||
    parsed.totalBytes < 0 ||
    parsed.totalBytes > maxRuntimeBytes
  ) {
    throw new Error("Packaged memory site-packages bundle metadata is incompatible.");
  }
  return parsed as unknown as MemorySitePackagesBundleMetadata;
}

async function readAndValidateManifestSitePackages(
  manifestPath: string,
  bundle: MemorySitePackagesBundleMetadata
): Promise<Map<string, ManifestFileEntry>> {
  const stat = await fs.lstat(manifestPath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > maxManifestFileBytes) {
    throw new Error("Packaged memory runtime manifest is missing or unsafe.");
  }
  const raw = await fs.readFile(manifestPath);
  const manifestSha256 = createHash("sha256").update(raw).digest("hex");
  if (manifestSha256 !== bundle.manifestSha256) {
    throw new Error("Packaged memory runtime manifest digest mismatch.");
  }
  const parsed: unknown = JSON.parse(raw.toString("utf8"));
  if (!isRecord(parsed) || parsed.schemaVersion !== 1 || parsed.assetId !== bundle.assetId || !isRecord(parsed.files)) {
    throw new Error("Packaged memory runtime manifest is incompatible with bundle metadata.");
  }
  const entries = new Map<string, ManifestFileEntry>();
  for (const [relative, value] of Object.entries(parsed.files)) {
    if (!relative.startsWith(sitePackagesPrefix)) continue;
    const archiveEntryName = relative.slice(sitePackagesPrefix.length);
    validateRelativeArchiveEntryName(archiveEntryName);
    if (
      !isRecord(value) ||
      typeof value.bytes !== "number" ||
      !Number.isSafeInteger(value.bytes) ||
      value.bytes < 0 ||
      value.bytes > maxRuntimeBytes ||
      typeof value.sha256 !== "string" ||
      !sha256HexPattern.test(value.sha256)
    ) {
      throw new Error(`Invalid manifest entry for site-packages/${archiveEntryName}`);
    }
    entries.set(archiveEntryName, { bytes: value.bytes, sha256: value.sha256 });
  }
  const digest = computeSitePackagesSha256(entries);
  if (
    digest.fileCount !== bundle.fileCount ||
    digest.totalBytes !== bundle.totalBytes ||
    digest.sitePackagesSha256 !== bundle.sitePackagesSha256
  ) {
    throw new Error("Packaged site-packages bundle digest does not match runtime manifest.");
  }
  return entries;
}

async function verifyArchiveFile(
  archivePath: string,
  bundle: MemorySitePackagesBundleMetadata,
  signal: AbortSignal
): Promise<void> {
  const stat = await fs.lstat(archivePath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== bundle.archiveBytes) {
    throw new Error("Packaged site-packages archive is missing or size mismatched.");
  }
  const hash = createHash("sha256");
  let bytes = 0;
  const stream = createReadStream(archivePath);
  try {
    for await (const chunk of stream) {
      throwIfAborted(signal);
      const buffer = chunk as Buffer;
      bytes += buffer.length;
      if (bytes > bundle.archiveBytes) {
        throw new Error("Packaged site-packages archive exceeded declared size.");
      }
      hash.update(buffer);
    }
  } finally {
    stream.destroy();
  }
  if (bytes !== bundle.archiveBytes || hash.digest("hex") !== bundle.archiveSha256) {
    throw new Error("Packaged site-packages archive failed SHA-256 verification.");
  }
}

async function writeStreamedEntry(
  readStream: NodeJS.ReadableStream,
  destinationPath: string,
  expected: ManifestFileEntry,
  signal: AbortSignal
): Promise<void> {
  if (expected.bytes <= smallEntryBufferLimitBytes) {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of readStream) {
      throwIfAborted(signal);
      const buffer = chunk as Buffer;
      bytes += buffer.length;
      if (bytes > expected.bytes) {
        throw new Error("Archived site-packages entry exceeded declared size.");
      }
      chunks.push(buffer);
    }
    if (bytes !== expected.bytes) {
      throw new Error("Archived site-packages entry size mismatch.");
    }
    const payload = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, bytes);
    if (createHash("sha256").update(payload).digest("hex") !== expected.sha256) {
      throw new Error("Archived site-packages entry failed SHA-256 verification.");
    }
    throwIfAborted(signal);
    await fs.writeFile(destinationPath, payload, { flag: "wx" });
    return;
  }

  const hash = createHash("sha256");
  let bytes = 0;
  const writer = createWriteStream(destinationPath, { flags: "wx" });
  const closed = new Promise<void>((resolve, reject) => {
    writer.once("error", reject);
    writer.once("close", () => resolve());
  });
  try {
    for await (const chunk of readStream) {
      throwIfAborted(signal);
      const buffer = chunk as Buffer;
      bytes += buffer.length;
      if (bytes > expected.bytes) {
        throw new Error("Archived site-packages entry exceeded declared size.");
      }
      hash.update(buffer);
      if (!writer.write(buffer)) {
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => reject(new Error("Memory runtime preparation was aborted."));
          const onDrain = () => {
            signal.removeEventListener("abort", onAbort);
            writer.off("error", onError);
            resolve();
          };
          const onError = (error: Error) => {
            signal.removeEventListener("abort", onAbort);
            writer.off("drain", onDrain);
            reject(error);
          };
          signal.addEventListener("abort", onAbort, { once: true });
          writer.once("drain", onDrain);
          writer.once("error", onError);
        });
      }
    }
    writer.end();
    await closed;
  } catch (error) {
    writer.destroy();
    await closed.catch(() => undefined);
    throw error;
  }
  if (bytes !== expected.bytes || hash.digest("hex") !== expected.sha256) {
    throw new Error("Archived site-packages entry failed SHA-256 verification.");
  }
}

async function extractArchiveStrictly(
  archivePath: string,
  stagingDir: string,
  bundle: MemorySitePackagesBundleMetadata,
  expectedEntries: Map<string, ManifestFileEntry>,
  requiredFiles: readonly string[],
  signal: AbortSignal
): Promise<void> {
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) => {
    yauzl.open(
      archivePath,
      { lazyEntries: true, autoClose: false, validateEntrySizes: true, strictFileNames: true },
      (error, value) => (error || !value ? reject(error ?? new Error("Failed to open site-packages archive.")) : resolve(value))
    );
  });
  let closed = false;
  const closeZip = () => {
    if (closed) return;
    closed = true;
    try {
      zip.close();
    } catch {
      // Ignore double-close on error or abort teardown.
    }
  };
  const onAbort = () => closeZip();
  signal.addEventListener("abort", onAbort, { once: true });

  try {
    throwIfAborted(signal);
    if (zip.entryCount !== bundle.fileCount) {
      throw new Error("Packaged site-packages archive entry count mismatch.");
    }
    const seen = new Set<string>();
    const createdDirs = new Set<string>([stagingDir]);
    let totalBytes = 0;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanupListeners = () => {
        signal.removeEventListener("abort", onPromiseAbort);
      };
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        reject(error);
      };
      const onPromiseAbort = () => fail(new Error("Memory runtime preparation was aborted."));
      signal.addEventListener("abort", onPromiseAbort, { once: true });
      zip.on("error", fail);
      zip.on("close", () => {
        if (signal.aborted) {
          onPromiseAbort();
        }
      });
      zip.on("end", () => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        resolve();
      });
      zip.on("entry", (entry: yauzl.Entry) => {
        void (async () => {
          throwIfAborted(signal);
          const unixType = (entry.externalFileAttributes >>> 16) & 0xf000;
          if (
            (entry.generalPurposeBitFlag & 1) !== 0 ||
            entry.compressionMethod !== 0 ||
            (unixType !== 0 && unixType !== 0x8000)
          ) {
            throw new Error(`Unsafe site-packages archive entry: ${entry.fileName}`);
          }
          const segments = validateRelativeArchiveEntryName(entry.fileName);
          if (seen.has(entry.fileName)) {
            throw new Error(`Duplicate site-packages archive entry: ${entry.fileName}`);
          }
          seen.add(entry.fileName);

          const expected = expectedEntries.get(entry.fileName);
          if (!expected || entry.uncompressedSize !== expected.bytes) {
            throw new Error(`Unlisted or mismatched site-packages archive entry: ${entry.fileName}`);
          }

          const destinationPath = path.resolve(stagingDir, ...segments);
          assertContainedPath(stagingDir, destinationPath, "Site-packages archive entry escaped staging directory.");
          const parentDir = path.dirname(destinationPath);
          if (!createdDirs.has(parentDir)) {
            await fs.mkdir(parentDir, { recursive: true });
            let cursor = parentDir;
            while (!createdDirs.has(cursor)) {
              assertContainedPath(stagingDir, cursor, "Created directory escaped staging directory.");
              createdDirs.add(cursor);
              cursor = path.dirname(cursor);
            }
          }

          const readStream = await new Promise<NodeJS.ReadableStream>((done, openFail) => {
            zip.openReadStream(entry, (error, value) => (error || !value ? openFail(error ?? new Error("Missing entry stream.")) : done(value)));
          });
          await writeStreamedEntry(readStream, destinationPath, expected, signal);
          totalBytes += expected.bytes;
          throwIfAborted(signal);
          zip.readEntry();
        })().catch(fail);
      });
      zip.readEntry();
    });

    if (seen.size !== bundle.fileCount || totalBytes !== bundle.totalBytes) {
      throw new Error("Extracted site-packages totals do not match bundle metadata.");
    }
    for (const required of requiredFiles) {
      if (!seen.has(required)) {
        throw new Error(`Required site-packages file missing from archive: ${required}`);
      }
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
    closeZip();
  }
}

async function resolveValidReadyCache(
  targetDir: string,
  realCacheRoot: string,
  bundle: MemorySitePackagesBundleMetadata,
  requiredFiles: readonly string[]
): Promise<string | undefined> {
  try {
    const dirStat = await fs.lstat(targetDir);
    if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) return undefined;
    const realTargetDir = await fs.realpath(targetDir);
    assertContainedPath(realCacheRoot, realTargetDir, "Memory runtime cache directory escaped its root.");

    const readyPath = path.join(realTargetDir, MEMORY_RUNTIME_READY_FILE);
    const readyStat = await fs.lstat(readyPath);
    if (!readyStat.isFile() || readyStat.isSymbolicLink() || readyStat.size <= 0 || readyStat.size > maxReadyFileBytes) {
      return undefined;
    }
    const ready: unknown = JSON.parse(await fs.readFile(readyPath, "utf8"));
    if (!isRecord(ready) || Object.keys(ready).some((key) => !allowedReadyKeys.has(key))) {
      return undefined;
    }
    const marker = ready as Partial<ReadyCacheMarker>;
    if (
      marker.schemaVersion !== 1 ||
      marker.assetId !== bundle.assetId ||
      marker.sitePackagesSha256 !== bundle.sitePackagesSha256 ||
      marker.archiveSha256 !== bundle.archiveSha256 ||
      marker.archiveBytes !== bundle.archiveBytes ||
      marker.fileCount !== bundle.fileCount ||
      marker.totalBytes !== bundle.totalBytes
    ) {
      return undefined;
    }

    for (const required of requiredFiles) {
      const segments = validateRelativeArchiveEntryName(required);
      const entryPath = path.resolve(realTargetDir, ...segments);
      assertContainedPath(realTargetDir, entryPath, "Required memory runtime entry escaped cache directory.");
      const entryStat = await fs.lstat(entryPath);
      if (!entryStat.isFile() || entryStat.isSymbolicLink()) return undefined;
      const realEntryPath = await fs.realpath(entryPath);
      assertContainedPath(realTargetDir, realEntryPath, "Required memory runtime entry escaped cache directory.");
    }
    return realTargetDir;
  } catch {
    return undefined;
  }
}

export class MemoryRuntimeCacheManager {
  private readonly requiredFiles: readonly string[];
  private readonly inFlight = new Map<string, Promise<string>>();
  private readonly activeControllers = new Set<AbortController>();
  private readonly activeStagingDirs = new Set<string>();
  private shuttingDown = false;

  constructor(options: MemoryRuntimeCacheOptions = {}) {
    this.requiredFiles = options.requiredFiles ?? REQUIRED_SITE_PACKAGE_FILES;
  }

  async hasPackagedBundle(runtimeDirectory: string): Promise<boolean> {
    if (!path.isAbsolute(runtimeDirectory)) return false;
    const resolved = path.resolve(runtimeDirectory);
    if (!(await isNonSymlinkEntry(resolved, "directory"))) return false;
    const [hasArchive, hasBundle, hasManifest] = await Promise.all([
      isNonSymlinkEntry(path.join(resolved, MEMORY_SITE_PACKAGES_ARCHIVE_NAME), "file"),
      isNonSymlinkEntry(path.join(resolved, MEMORY_SITE_PACKAGES_BUNDLE_FILE), "file"),
      isNonSymlinkEntry(path.join(resolved, MEMORY_RUNTIME_MANIFEST_FILE), "file")
    ]);
    return hasArchive && hasBundle && hasManifest;
  }

  ensureSitePackagesReady(runtimeDirectory: string, cacheRoot: string): Promise<string> {
    if (!path.isAbsolute(runtimeDirectory) || !path.isAbsolute(cacheRoot)) {
      return Promise.reject(new Error("Memory runtime and cache paths must be absolute."));
    }
    const resolvedRuntime = path.resolve(runtimeDirectory);
    const resolvedCacheRoot = path.resolve(cacheRoot);
    const key = `${resolvedRuntime}\0${resolvedCacheRoot}`;
    const existing = this.inFlight.get(key);
    if (existing) return existing;

    if (this.shuttingDown) {
      return Promise.reject(new Error("Memory runtime cache manager is shutting down."));
    }

    const controller = new AbortController();
    this.activeControllers.add(controller);
    const task = this.prepareSitePackages(resolvedRuntime, resolvedCacheRoot, controller.signal).finally(() => {
      this.activeControllers.delete(controller);
      if (this.inFlight.get(key) === task) {
        this.inFlight.delete(key);
      }
    });
    this.inFlight.set(key, task);
    return task;
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    for (const controller of this.activeControllers) {
      controller.abort("shutdown");
    }
    await Promise.allSettled([...this.inFlight.values()]);
  }

  resume(): void {
    this.shuttingDown = false;
  }

  private async cleanupStaleEntries(realCacheRoot: string, activeDirectoryName: string): Promise<void> {
    try {
      const entries = await fs.readdir(realCacheRoot, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isSymbolicLink() || entry.name === activeDirectoryName) continue;
        const removable =
          cacheDirPattern.test(entry.name) ||
          stagingDirPattern.test(entry.name) ||
          staleDirPattern.test(entry.name);
        if (!removable) continue;
        const entryPath = path.join(realCacheRoot, entry.name);
        if (this.activeStagingDirs.has(entryPath)) continue;
        await fs.rm(entryPath, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 }).catch(() => undefined);
      }
    } catch {
      // Best-effort cleanup of old cache generations.
    }
  }

  private async prepareSitePackages(
    runtimeDirectory: string,
    cacheRoot: string,
    signal: AbortSignal
  ): Promise<string> {
    throwIfAborted(signal);
    const runtimeStat = await fs.lstat(runtimeDirectory);
    if (!runtimeStat.isDirectory() || runtimeStat.isSymbolicLink()) {
      throw new Error("Packaged memory runtime directory is missing or unsafe.");
    }
    const realRuntimeDir = await fs.realpath(runtimeDirectory);
    const bundlePath = path.join(realRuntimeDir, MEMORY_SITE_PACKAGES_BUNDLE_FILE);
    const manifestPath = path.join(realRuntimeDir, MEMORY_RUNTIME_MANIFEST_FILE);
    const archivePath = path.join(realRuntimeDir, MEMORY_SITE_PACKAGES_ARCHIVE_NAME);
    const bundle = await readAndValidateBundle(bundlePath);
    const targetDirName = `sp-${bundle.sitePackagesSha256.slice(0, 16)}`;

    // Fast path: check existing cache before creating directories or hashing the archive.
    if (await isNonSymlinkEntry(cacheRoot, "directory")) {
      const realCacheRoot = await fs.realpath(cacheRoot);
      const targetDir = path.join(realCacheRoot, targetDirName);
      const valid = await resolveValidReadyCache(targetDir, realCacheRoot, bundle, this.requiredFiles);
      if (valid) return valid;
    }

    throwIfAborted(signal);
    const expectedEntries = await readAndValidateManifestSitePackages(manifestPath, bundle);
    await verifyArchiveFile(archivePath, bundle, signal);

    await fs.mkdir(cacheRoot, { recursive: true });
    const cacheRootStat = await fs.lstat(cacheRoot);
    if (!cacheRootStat.isDirectory() || cacheRootStat.isSymbolicLink()) {
      throw new Error("Memory runtime cache root must not be a symbolic link.");
    }
    const realCacheRoot = await fs.realpath(cacheRoot);
    const targetDir = path.join(realCacheRoot, targetDirName);
    assertContainedPath(realCacheRoot, targetDir, "Memory runtime cache directory escaped its root.");

    const stagingDir = path.join(realCacheRoot, `.tmp-${randomUUID().replace(/-/g, "").slice(0, 8)}`);
    assertContainedPath(realCacheRoot, stagingDir, "Memory runtime staging directory escaped its root.");
    this.activeStagingDirs.add(stagingDir);
    let promoted = false;
    let staleBackupDir: string | undefined;

    try {
      await fs.mkdir(stagingDir, { recursive: false });
      await extractArchiveStrictly(archivePath, stagingDir, bundle, expectedEntries, this.requiredFiles, signal);

      const marker: ReadyCacheMarker = {
        schemaVersion: 1,
        assetId: bundle.assetId,
        sitePackagesSha256: bundle.sitePackagesSha256,
        archiveSha256: bundle.archiveSha256,
        archiveBytes: bundle.archiveBytes,
        fileCount: bundle.fileCount,
        totalBytes: bundle.totalBytes
      };
      await fs.writeFile(
        path.join(stagingDir, MEMORY_RUNTIME_READY_FILE),
        `${JSON.stringify(marker)}\n`,
        { flag: "wx", encoding: "utf8" }
      );

      throwIfAborted(signal);
      let existingTargetStat: Awaited<ReturnType<typeof fs.lstat>> | undefined;
      try {
        existingTargetStat = await fs.lstat(targetDir);
      } catch (error) {
        if (!isErrnoWithCode(error, "ENOENT")) throw error;
      }

      if (existingTargetStat) {
        const concurrentValid = await resolveValidReadyCache(targetDir, realCacheRoot, bundle, this.requiredFiles);
        if (concurrentValid) {
          return concurrentValid;
        }
        if (existingTargetStat.isSymbolicLink()) {
          throw new Error("Memory runtime cache target must not be a symbolic link.");
        }
        staleBackupDir = path.join(realCacheRoot, `.stale-${randomUUID().replace(/-/g, "").slice(0, 8)}`);
        await renameWithRetry(targetDir, staleBackupDir, signal);
      }

      try {
        await renameWithRetry(stagingDir, targetDir, signal);
        promoted = true;
      } catch (error) {
        const concurrentValid = await resolveValidReadyCache(targetDir, realCacheRoot, bundle, this.requiredFiles);
        if (concurrentValid) {
          return concurrentValid;
        }
        throw error;
      }

      const verified = await resolveValidReadyCache(targetDir, realCacheRoot, bundle, this.requiredFiles);
      if (!verified) {
        throw new Error("Promoted memory runtime cache failed post-extract validation.");
      }
      if (staleBackupDir) {
        await fs.rm(staleBackupDir, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 }).catch(() => undefined);
      }
      await this.cleanupStaleEntries(realCacheRoot, targetDirName);
      return verified;
    } finally {
      this.activeStagingDirs.delete(stagingDir);
      if (!promoted) {
        await fs.rm(stagingDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => undefined);
      }
    }
  }
}
