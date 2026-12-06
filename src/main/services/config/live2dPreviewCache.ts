import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type {
  LocalPetLive2DPreviewSaveRequest,
  LocalPetLive2DPreviewSaveResult
} from "../../../shared/types/pet";
import { assertValidPetId } from "../../../shared/validation/petId";
import { writeBufferFileAtomically } from "./durableJsonFile";
import {
  assertExistingLocalPetDirectoryContained,
  assertPathContained,
  ensureSafeLocalPetSubdirectory,
  getLocalPetConfigPath,
  getLocalPetDirectoryPath,
  isStoredPetDefinitionForId
} from "./petConfigPersistence";
import { withPetConfigWriteLock } from "./petConfigWriteQueue";
import {
  petResourceProtocol,
  resolvePetResourcePathForProtocol,
  resolveRealResourcePathForProtocol,
  toPetResourceUrl
} from "./petResourceProtocol";

const previewCacheVersion = "v1";
const previewFilePrefix = "live2d-preview-";
const previewFilePattern = /^live2d-preview-v\d+-[a-f0-9]{16}\.png$/;
const pngDataUrlPattern = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/;
const pngMagicHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const minPreviewPngBytes = 67;
const maxPreviewPngBytes = 4 * 1024 * 1024;

export interface LocalLive2DModelEntryInfo {
  realEntryPath: string;
  relativeEntryPath: string;
  size: number;
  mtimeMs: number;
}

export function createLive2DPreviewFileName(
  info: Pick<LocalLive2DModelEntryInfo, "relativeEntryPath" | "size" | "mtimeMs">
): string {
  const digest = createHash("sha256")
    .update(`${previewCacheVersion}|${info.relativeEntryPath}|${info.size}|${Math.trunc(info.mtimeMs)}`)
    .digest("hex")
    .slice(0, 16);

  return `${previewFilePrefix}${previewCacheVersion}-${digest}.png`;
}

function parseLocalModelResourceSegments(petId: string, modelPath: string): string[] | undefined {
  let parsedUrl: URL;

  try {
    parsedUrl = new URL(modelPath);
  } catch {
    return undefined;
  }

  if (parsedUrl.protocol !== `${petResourceProtocol}:` || parsedUrl.hostname !== "local") {
    return undefined;
  }

  let segments: string[];

  try {
    segments = parsedUrl.pathname
      .split("/")
      .filter(Boolean)
      .map((part) => decodeURIComponent(part));
  } catch {
    return undefined;
  }

  if (segments.length < 3 || segments[1] !== "live2d") {
    return undefined;
  }

  try {
    if (assertValidPetId(segments[0]) !== petId) {
      return undefined;
    }
  } catch {
    return undefined;
  }

  return segments.slice(2);
}

async function resolveLocalModelEntryInfo(
  petId: string,
  modelPath: string
): Promise<LocalLive2DModelEntryInfo | undefined> {
  const targetPetId = assertValidPetId(petId);
  const relativeSegments = parseLocalModelResourceSegments(targetPetId, modelPath);

  if (!relativeSegments) {
    return undefined;
  }

  const resolved = resolvePetResourcePathForProtocol(modelPath);
  const realEntryPath = await resolveRealResourcePathForProtocol(resolved);
  const stat = await fs.stat(realEntryPath);

  if (!stat.isFile()) {
    return undefined;
  }

  return {
    realEntryPath,
    relativeEntryPath: relativeSegments.join("/"),
    size: stat.size,
    mtimeMs: Math.trunc(stat.mtimeMs)
  };
}

function decodeValidPreviewPngDataUrl(dataUrl: string): Buffer | undefined {
  const match = pngDataUrlPattern.exec(dataUrl);

  if (!match) {
    return undefined;
  }

  const buffer = Buffer.from(match[1], "base64");

  if (
    buffer.byteLength < minPreviewPngBytes ||
    buffer.byteLength > maxPreviewPngBytes ||
    !buffer.subarray(0, pngMagicHeader.length).equals(pngMagicHeader)
  ) {
    return undefined;
  }

  return buffer;
}

/**
 * Read-only lookup for an existing cached static preview image matching the
 * pet's current Live2D model entry file. Never creates directories or writes disk.
 */
export async function resolveLive2DPreviewImageUrl(
  petId: string,
  modelPath?: string
): Promise<string | undefined> {
  if (!modelPath?.trim()) {
    return undefined;
  }

  try {
    const targetPetId = assertValidPetId(petId);
    const entryInfo = await resolveLocalModelEntryInfo(targetPetId, modelPath);

    if (!entryInfo) {
      return undefined;
    }

    const petDirectoryPath = getLocalPetDirectoryPath(targetPetId);
    const assetsDirectoryPath = path.resolve(petDirectoryPath, "assets");
    const fileName = createLive2DPreviewFileName(entryInfo);
    const candidatePath = path.resolve(assetsDirectoryPath, fileName);
    assertPathContained(assetsDirectoryPath, candidatePath, "Invalid preview image path.");

    const stat = await fs.lstat(candidatePath);

    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.size < minPreviewPngBytes ||
      stat.size > maxPreviewPngBytes
    ) {
      return undefined;
    }

    const verifiedPetDirectoryPath = await assertExistingLocalPetDirectoryContained(targetPetId);
    const [realPetDir, realAssetsDir, realCandidatePath] = await Promise.all([
      fs.realpath(verifiedPetDirectoryPath),
      fs.realpath(assetsDirectoryPath),
      fs.realpath(candidatePath)
    ]);
    assertPathContained(realPetDir, realAssetsDir, "Pet assets directory escaped its root.");
    assertPathContained(realAssetsDir, realCandidatePath, "Preview image escaped the assets directory.");

    return toPetResourceUrl(candidatePath);
  } catch {
    return undefined;
  }
}

export async function clearLive2DPreviewSnapshots(
  petId: string,
  keepFileName?: string
): Promise<void> {
  const targetPetId = assertValidPetId(petId);
  const petDirectoryPath = await assertExistingLocalPetDirectoryContained(targetPetId);
  const assetsDirectoryPath = path.resolve(petDirectoryPath, "assets");

  let assetsStat;
  try {
    assetsStat = await fs.lstat(assetsDirectoryPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return;
    }
    throw error;
  }

  if (!assetsStat.isDirectory() || assetsStat.isSymbolicLink()) {
    return;
  }

  const [realPetDir, realAssetsDir] = await Promise.all([
    fs.realpath(petDirectoryPath),
    fs.realpath(assetsDirectoryPath)
  ]);
  assertPathContained(realPetDir, realAssetsDir, "Pet assets directory escaped its root.");

  const entries = await fs.readdir(assetsDirectoryPath, { withFileTypes: true });

  for (const entry of entries) {
    if (!previewFilePattern.test(entry.name) || entry.name === keepFileName) {
      continue;
    }

    if (entry.isSymbolicLink() || !entry.isFile()) {
      continue;
    }

    const entryPath = path.resolve(assetsDirectoryPath, entry.name);
    assertPathContained(assetsDirectoryPath, entryPath, "Preview image cleanup escaped assets.");

    try {
      const entryStat = await fs.lstat(entryPath);
      if (entryStat.isFile() && !entryStat.isSymbolicLink()) {
        await fs.rm(entryPath, { force: true });
      }
    } catch {
      // Best-effort cleanup of stale derived preview images.
    }
  }
}

export async function saveLocalPetLive2DPreviewSnapshot(
  request: LocalPetLive2DPreviewSaveRequest
): Promise<LocalPetLive2DPreviewSaveResult> {
  let targetPetId: string;

  try {
    targetPetId = assertValidPetId(request.petId);
  } catch (error: unknown) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "桌宠 ID 无效。"
    };
  }

  const pngBuffer = decodeValidPreviewPngDataUrl(request.dataUrl);

  if (!pngBuffer) {
    return {
      ok: false,
      message: "预览图数据格式无效或超出大小限制。"
    };
  }

  return withPetConfigWriteLock(targetPetId, async () => {
    try {
      await assertExistingLocalPetDirectoryContained(targetPetId);
      const rawConfig = (await fs.readFile(getLocalPetConfigPath(targetPetId), "utf8")).replace(
        /^\uFEFF/,
        ""
      );
      const parsed = JSON.parse(rawConfig) as unknown;

      if (!isStoredPetDefinitionForId(parsed, targetPetId)) {
        return {
          ok: false,
          message: "只能给已保存的本地桌宠缓存预览图。"
        };
      }

      const storedModelPath = typeof parsed.modelPath === "string" ? parsed.modelPath.trim() : "";

      if (!storedModelPath) {
        return {
          ok: false,
          message: "该桌宠尚未配置 Live2D 模型。"
        };
      }

      if (
        storedModelPath.startsWith(`${petResourceProtocol}://`) &&
        storedModelPath !== request.modelPath
      ) {
        return {
          ok: false,
          message: "桌宠模型已更新，旧预览图已忽略。"
        };
      }

      const entryInfo = await resolveLocalModelEntryInfo(targetPetId, request.modelPath);

      if (!entryInfo) {
        return {
          ok: false,
          message: "Live2D 模型路径无效，无法保存预览图。"
        };
      }

      const assetsDirectoryPath = await ensureSafeLocalPetSubdirectory(targetPetId, "assets");
      const fileName = createLive2DPreviewFileName(entryInfo);
      const targetPath = path.resolve(assetsDirectoryPath, fileName);
      assertPathContained(assetsDirectoryPath, targetPath, "Invalid preview image path.");

      await writeBufferFileAtomically(targetPath, pngBuffer);
      await clearLive2DPreviewSnapshots(targetPetId, fileName).catch(() => undefined);

      return {
        ok: true,
        message: "预览图已缓存。",
        previewImage: toPetResourceUrl(targetPath)
      };
    } catch (error: unknown) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : "预览图缓存保存失败。"
      };
    }
  });
}
