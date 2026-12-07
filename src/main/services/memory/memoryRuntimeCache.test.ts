import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ZipFile } from "yazl";
import {
  MEMORY_RUNTIME_MANIFEST_FILE,
  MEMORY_RUNTIME_READY_FILE,
  MEMORY_SITE_PACKAGES_ARCHIVE_NAME,
  MEMORY_SITE_PACKAGES_BUNDLE_FILE,
  MemoryRuntimeCacheManager,
  REQUIRED_SITE_PACKAGE_FILES,
  computeSitePackagesSha256,
  resolveDefaultMemoryRuntimeCacheRoot,
  validateRelativeArchiveEntryName
} from "./memoryRuntimeCache";

const fixedDosMtime = new Date(1980, 0, 1, 0, 0, 0);

function sha256(content: Buffer | string): string {
  return createHash("sha256").update(content).digest("hex");
}

async function writeZip(
  targetZip: string,
  entries: Array<{ name: string; content: Buffer; compress?: boolean; mode?: number }>
): Promise<{ bytes: number; sha256: string }> {
  const zip = new ZipFile();
  const writer = createWriteStream(targetZip);
  const hash = createHash("sha256");
  let bytes = 0;

  const done = new Promise<{ bytes: number; sha256: string }>((resolve, reject) => {
    zip.on("error", reject);
    zip.outputStream.on("error", reject);
    writer.on("error", reject);
    writer.on("close", () => resolve({ bytes, sha256: hash.digest("hex") }));
    zip.outputStream.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      hash.update(chunk);
      writer.write(chunk);
    });
    zip.outputStream.on("end", () => writer.end());
  });

  for (const entry of entries) {
    zip.addBuffer(entry.content, entry.name, {
      compress: entry.compress ?? false,
      mtime: fixedDosMtime,
      mode: entry.mode ?? 0o100644
    });
  }
  zip.end();
  return done;
}

async function createPackagedRuntimeFixture(
  runtimeDir: string,
  extraFiles: Record<string, Buffer | string> = {},
  options: { compress?: boolean; assetId?: string; mode?: number } = {}
) {
  await fs.mkdir(runtimeDir, { recursive: true });
  const rawFiles: Record<string, Buffer> = {};
  for (const required of REQUIRED_SITE_PACKAGE_FILES) {
    rawFiles[required] = Buffer.from(`# ${required}\n`, "utf8");
  }
  rawFiles["empty_pkg/__init__.py"] = Buffer.alloc(0);
  rawFiles["large_pkg/blob.bin"] = Buffer.alloc(300 * 1024, 0x42);
  for (const [name, value] of Object.entries(extraFiles)) {
    rawFiles[name] = typeof value === "string" ? Buffer.from(value, "utf8") : value;
  }

  const manifestEntries = new Map<string, { bytes: number; sha256: string }>();
  const manifestFiles: Record<string, { bytes: number; sha256: string }> = {
    "runtime/python.exe": { bytes: 4, sha256: sha256("py3x") }
  };
  const sortedNames = Object.keys(rawFiles).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const name of sortedNames) {
    const content = rawFiles[name];
    const details = { bytes: content.length, sha256: sha256(content) };
    manifestEntries.set(name, details);
    manifestFiles[`site-packages/${name}`] = details;
  }

  const assetId = options.assetId ?? "zhuomianling-memory-sidecar-windows-x64-v1";
  const manifestBuffer = Buffer.from(
    JSON.stringify({
      schemaVersion: 1,
      assetId,
      fileCount: Object.keys(manifestFiles).length,
      totalBytes: Object.values(manifestFiles).reduce((sum, entry) => sum + entry.bytes, 0),
      files: manifestFiles
    }),
    "utf8"
  );
  await fs.writeFile(path.join(runtimeDir, MEMORY_RUNTIME_MANIFEST_FILE), manifestBuffer);

  const archivePath = path.join(runtimeDir, MEMORY_SITE_PACKAGES_ARCHIVE_NAME);
  const archive = await writeZip(
    archivePath,
    sortedNames.map((name) => ({ name, content: rawFiles[name], compress: options.compress, mode: options.mode }))
  );
  const digest = computeSitePackagesSha256(manifestEntries);
  const bundle = {
    schemaVersion: 1 as const,
    assetId,
    archiveName: MEMORY_SITE_PACKAGES_ARCHIVE_NAME,
    compression: "store" as const,
    manifestSha256: sha256(manifestBuffer),
    sitePackagesSha256: digest.sitePackagesSha256,
    archiveBytes: archive.bytes,
    archiveSha256: archive.sha256,
    fileCount: digest.fileCount,
    totalBytes: digest.totalBytes
  };
  await fs.writeFile(path.join(runtimeDir, MEMORY_SITE_PACKAGES_BUNDLE_FILE), JSON.stringify(bundle, null, 2), "utf8");
  return { bundle, archivePath, manifestPath: path.join(runtimeDir, MEMORY_RUNTIME_MANIFEST_FILE), rawFiles };
}

let tempDir = "";

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "zml-mem-rt-cache-"));
});

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

describe("MemoryRuntimeCacheManager", () => {
  it("resolves cache root under LOCALAPPDATA with home fallback", () => {
    const customLocal = path.resolve(tempDir, "LocalApp");
    expect(resolveDefaultMemoryRuntimeCacheRoot({ localAppData: customLocal, homeDirectory: tempDir }))
      .toBe(path.join(customLocal, "zhuomianling", "memory-runtime"));
    expect(resolveDefaultMemoryRuntimeCacheRoot({ localAppData: "relative-ignored", homeDirectory: tempDir }))
      .toBe(path.join(tempDir, "AppData", "Local", "zhuomianling", "memory-runtime"));
  });

  it("extracts atomically on first use (including 0-byte and >256KiB files), reuses warm cache, and prunes old versions", async () => {
    const runtimeDir = path.join(tempDir, "runtime");
    const cacheRoot = path.join(tempDir, "cache");
    const staleVersionDir = path.join(cacheRoot, "sp-0123456789abcdef");
    const staleTmpDir = path.join(cacheRoot, ".tmp-deadbeef");
    const unrelatedDir = path.join(cacheRoot, "keep-me");
    await fs.mkdir(staleVersionDir, { recursive: true });
    await fs.mkdir(staleTmpDir, { recursive: true });
    await fs.mkdir(unrelatedDir, { recursive: true });

    const { bundle, archivePath, rawFiles } = await createPackagedRuntimeFixture(runtimeDir);
    const manager = new MemoryRuntimeCacheManager();
    expect(await manager.hasPackagedBundle(runtimeDir)).toBe(true);

    const extracted = await manager.ensureSitePackagesReady(runtimeDir, cacheRoot);
    expect(path.basename(extracted)).toBe(`sp-${bundle.sitePackagesSha256.slice(0, 16)}`);
    expect(await fs.readFile(path.join(extracted, "empty_pkg", "__init__.py"))).toEqual(Buffer.alloc(0));
    expect(await fs.readFile(path.join(extracted, "large_pkg", "blob.bin"))).toEqual(rawFiles["large_pkg/blob.bin"]);

    const remainingEntries = await fs.readdir(cacheRoot);
    expect(remainingEntries).toContain(path.basename(extracted));
    expect(remainingEntries).toContain("keep-me");
    expect(remainingEntries).not.toContain("sp-0123456789abcdef");
    expect(remainingEntries).not.toContain(".tmp-deadbeef");

    // Warm hit skips re-reading the archive when .ready.json and required files stay valid.
    await fs.writeFile(archivePath, "corrupted-after-extract", "utf8");
    const reused = await manager.ensureSitePackagesReady(runtimeDir, cacheRoot);
    expect(reused).toBe(extracted);
  });

  it("reuses warm cache when manifest changes outside site-packages (e.g. sidecar script update)", async () => {
    const runtimeDir = path.join(tempDir, "runtime");
    const cacheRoot = path.join(tempDir, "cache");
    const { bundle, manifestPath } = await createPackagedRuntimeFixture(runtimeDir);
    const manager = new MemoryRuntimeCacheManager();

    const first = await manager.ensureSitePackagesReady(runtimeDir, cacheRoot);
    const sentinelMarker = path.join(first, "memu", ".reused-check");
    await fs.writeFile(sentinelMarker, "still-here", "utf8");

    const updatedManifest = JSON.parse(await fs.readFile(manifestPath, "utf8")) as {
      files: Record<string, { bytes: number; sha256: string }>;
      fileCount: number;
      totalBytes: number;
    };
    updatedManifest.files["sidecar/new_file.py"] = { bytes: 5, sha256: sha256("hello") };
    updatedManifest.fileCount += 1;
    updatedManifest.totalBytes += 5;
    const updatedManifestRaw = Buffer.from(JSON.stringify(updatedManifest), "utf8");
    await fs.writeFile(manifestPath, updatedManifestRaw);
    await fs.writeFile(
      path.join(runtimeDir, MEMORY_SITE_PACKAGES_BUNDLE_FILE),
      JSON.stringify({ ...bundle, manifestSha256: sha256(updatedManifestRaw) }, null, 2),
      "utf8"
    );

    const second = await manager.ensureSitePackagesReady(runtimeDir, cacheRoot);
    expect(second).toBe(first);
    expect(await fs.readFile(sentinelMarker, "utf8")).toBe("still-here");
  });

  it("self-heals when a cached required file or ready marker is damaged", async () => {
    const runtimeDir = path.join(tempDir, "runtime");
    const cacheRoot = path.join(tempDir, "cache");
    await createPackagedRuntimeFixture(runtimeDir);
    const manager = new MemoryRuntimeCacheManager();

    const extracted = await manager.ensureSitePackagesReady(runtimeDir, cacheRoot);
    await fs.rm(path.join(extracted, "memu", "__init__.py"));

    const repaired = await manager.ensureSitePackagesReady(runtimeDir, cacheRoot);
    expect(repaired).toBe(extracted);
    expect(await fs.readFile(path.join(repaired, "memu", "__init__.py"), "utf8")).toBe("# memu/__init__.py\n");

    await fs.writeFile(path.join(extracted, MEMORY_RUNTIME_READY_FILE), "{bad-json", "utf8");
    const repairedAgain = await manager.ensureSitePackagesReady(runtimeDir, cacheRoot);
    expect(repairedAgain).toBe(extracted);
  });

  it("coalesces concurrent preparation calls into a single extraction", async () => {
    const runtimeDir = path.join(tempDir, "runtime");
    const cacheRoot = path.join(tempDir, "cache");
    await createPackagedRuntimeFixture(runtimeDir);
    const manager = new MemoryRuntimeCacheManager();

    const firstPromise = manager.ensureSitePackagesReady(runtimeDir, cacheRoot);
    const secondPromise = manager.ensureSitePackagesReady(runtimeDir, cacheRoot);
    expect(secondPromise).toBe(firstPromise);

    const [first, second] = await Promise.all([firstPromise, secondPromise]);
    expect(first).toBe(second);
  });

  it("rejects tampered archive, non-store compression, and cleans up staging directories", async () => {
    const tamperedDir = path.join(tempDir, "runtime-tampered");
    const cacheRoot = path.join(tempDir, "cache");
    const { archivePath } = await createPackagedRuntimeFixture(tamperedDir);
    const data = await fs.readFile(archivePath);
    data[0] ^= 0xff;
    await fs.writeFile(archivePath, data);

    const manager = new MemoryRuntimeCacheManager();
    await expect(manager.ensureSitePackagesReady(tamperedDir, cacheRoot)).rejects.toThrow(/SHA-256/i);

    const deflatedDir = path.join(tempDir, "runtime-deflated");
    await createPackagedRuntimeFixture(deflatedDir, {}, { compress: true });
    await expect(manager.ensureSitePackagesReady(deflatedDir, cacheRoot)).rejects.toThrow(/Unsafe site-packages archive entry/i);

    const symlinkDir = path.join(tempDir, "runtime-symlink");
    await createPackagedRuntimeFixture(symlinkDir, {}, { mode: 0o120777 });
    await expect(manager.ensureSitePackagesReady(symlinkDir, cacheRoot)).rejects.toThrow(/Unsafe site-packages archive entry/i);

    for (const unsafeName of ["../escape.py", "a/../../b.py", "/abs.py", "a\\b.py", "C:evil.py", "pkg/__pycache__/a.pyc"]) {
      expect(() => validateRelativeArchiveEntryName(unsafeName)).toThrow(/Unsafe memory runtime archive entry/i);
    }

    const entries = await fs.readdir(cacheRoot);
    expect(entries.filter((name) => name.startsWith(".tmp-"))).toEqual([]);
  });

  it("rejects new extraction during shutdown and resumes cleanly after failed installer launch", async () => {
    const runtimeDir = path.join(tempDir, "runtime");
    const cacheRoot = path.join(tempDir, "cache");
    await createPackagedRuntimeFixture(runtimeDir);
    const manager = new MemoryRuntimeCacheManager();

    await manager.shutdown();
    await expect(manager.ensureSitePackagesReady(runtimeDir, cacheRoot)).rejects.toThrow(/shutting down/i);

    manager.resume();
    const extracted = await manager.ensureSitePackagesReady(runtimeDir, cacheRoot);
    expect(await fs.readFile(path.join(extracted, "numpy", "__init__.py"), "utf8")).toBe("# numpy/__init__.py\n");
  });
});
