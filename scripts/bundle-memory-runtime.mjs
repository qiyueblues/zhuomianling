import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import {
  cp,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ZipFile } from "yazl";

const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = path.resolve(path.dirname(scriptPath), "..");
const defaultSourceRoot = path.join(projectRoot, ".cache", "memory-sidecar-release");
const defaultTargetRoot = path.join(projectRoot, ".cache", "memory-sidecar-packaged");

export const SITE_PACKAGES_ARCHIVE_NAME = "site-packages.zip";
export const SITE_PACKAGES_BUNDLE_FILE = "site-packages.bundle.json";
export const SITE_PACKAGES_PREFIX = "site-packages/";
export const UNPACKED_TOP_LEVEL_DIRS = [
  "model",
  "runtime",
  "sidecar",
  "third-party-licenses"
];
export const PACKAGED_TOP_LEVEL_ENTRIES = new Set([
  ...UNPACKED_TOP_LEVEL_DIRS,
  "runtime-manifest.json",
  SITE_PACKAGES_ARCHIVE_NAME,
  SITE_PACKAGES_BUNDLE_FILE
]);

// yazl converts Date using local-time getters when writing DOS timestamps.
const deterministicDosMtime = new Date(1980, 0, 1, 0, 0, 0);
const deterministicFileMode = 0o100644;

export function compareCodePoints(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function computeSitePackagesDigest(manifestFiles) {
  const entries = Object.entries(manifestFiles ?? {})
    .filter(([relative]) => relative.startsWith(SITE_PACKAGES_PREFIX))
    .map(([relative, details]) => ({
      archiveName: relative.slice(SITE_PACKAGES_PREFIX.length),
      bytes: details?.bytes,
      sha256: details?.sha256
    }))
    .sort((left, right) => compareCodePoints(left.archiveName, right.archiveName));

  const hash = createHash("sha256");
  let totalBytes = 0;
  for (const entry of entries) {
    if (
      !entry.archiveName ||
      !Number.isSafeInteger(entry.bytes) ||
      entry.bytes < 0 ||
      typeof entry.sha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(entry.sha256)
    ) {
      throw new Error(`Invalid site-packages manifest entry: ${entry.archiveName || "<empty>"}`);
    }
    totalBytes += entry.bytes;
    hash.update(`${entry.archiveName}\0${entry.bytes}\0${entry.sha256}\n`, "utf8");
  }
  return {
    entries,
    fileCount: entries.length,
    totalBytes,
    sitePackagesSha256: hash.digest("hex")
  };
}

export async function sha256File(target) {
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of createReadStream(target)) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  return { bytes, sha256: hash.digest("hex") };
}

function assertDefaultCachePath(target) {
  const relative = path.relative(projectRoot, target);
  if (relative.startsWith("..") || path.isAbsolute(relative) || !relative.startsWith(`.cache${path.sep}`)) {
    throw new Error("Packaged memory runtime output escaped the project cache directory.");
  }
}

async function walkNonSymlinkFiles(root, baseRoot = root) {
  const files = [];
  const entries = (await readdir(root, { withFileTypes: true }))
    .sort((left, right) => compareCodePoints(left.name, right.name));
  for (const entry of entries) {
    const target = path.join(root, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Symbolic link is forbidden: ${path.relative(baseRoot, target)}`);
    }
    if (entry.isDirectory()) {
      files.push(...await walkNonSymlinkFiles(target, baseRoot));
    } else if (entry.isFile()) {
      files.push(path.relative(baseRoot, target).replaceAll(path.sep, "/"));
    } else {
      throw new Error(`Unsupported entry type: ${path.relative(baseRoot, target)}`);
    }
  }
  return files;
}

async function copyTreeStrictly(source, destination) {
  await mkdir(destination, { recursive: true });
  const entries = (await readdir(source, { withFileTypes: true }))
    .sort((left, right) => compareCodePoints(left.name, right.name));
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      throw new Error(`Symbolic link is forbidden while copying: ${entry.name}`);
    }
    const sourcePath = path.join(source, entry.name);
    const destinationPath = path.join(destination, entry.name);
    if (entry.isDirectory()) {
      await copyTreeStrictly(sourcePath, destinationPath);
    } else if (entry.isFile()) {
      await cp(sourcePath, destinationPath, { force: false, errorOnExist: true });
    } else {
      throw new Error(`Unsupported entry type while copying: ${entry.name}`);
    }
  }
}

async function isPackagedOutputUpToDate(targetRoot, manifest, manifestSha256, digest) {
  try {
    const rootStat = await lstat(targetRoot);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return false;
    const topLevel = new Set(await readdir(targetRoot));
    if (
      topLevel.size !== PACKAGED_TOP_LEVEL_ENTRIES.size ||
      [...topLevel].some((name) => !PACKAGED_TOP_LEVEL_ENTRIES.has(name))
    ) {
      return false;
    }

    const bundlePath = path.join(targetRoot, SITE_PACKAGES_BUNDLE_FILE);
    const bundleStat = await lstat(bundlePath);
    if (!bundleStat.isFile() || bundleStat.isSymbolicLink() || bundleStat.size > 8192) return false;
    const bundle = JSON.parse(await readFile(bundlePath, "utf8"));
    if (
      bundle?.schemaVersion !== 1 ||
      bundle.assetId !== manifest.assetId ||
      bundle.archiveName !== SITE_PACKAGES_ARCHIVE_NAME ||
      bundle.compression !== "store" ||
      bundle.manifestSha256 !== manifestSha256 ||
      bundle.sitePackagesSha256 !== digest.sitePackagesSha256 ||
      bundle.fileCount !== digest.fileCount ||
      bundle.totalBytes !== digest.totalBytes ||
      !Number.isSafeInteger(bundle.archiveBytes) ||
      typeof bundle.archiveSha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(bundle.archiveSha256)
    ) {
      return false;
    }

    const targetManifestPath = path.join(targetRoot, "runtime-manifest.json");
    const targetManifestStat = await lstat(targetManifestPath);
    if (!targetManifestStat.isFile() || targetManifestStat.isSymbolicLink()) return false;
    if ((await sha256File(targetManifestPath)).sha256 !== manifestSha256) return false;

    const archivePath = path.join(targetRoot, SITE_PACKAGES_ARCHIVE_NAME);
    const archiveStat = await lstat(archivePath);
    if (!archiveStat.isFile() || archiveStat.isSymbolicLink() || archiveStat.size !== bundle.archiveBytes) {
      return false;
    }
    const actualArchive = await sha256File(archivePath);
    if (actualArchive.bytes !== bundle.archiveBytes || actualArchive.sha256 !== bundle.archiveSha256) {
      return false;
    }

    const expectedUnpacked = Object.entries(manifest.files)
      .filter(([relative]) => !relative.startsWith(SITE_PACKAGES_PREFIX))
      .sort(([left], [right]) => compareCodePoints(left, right));
    const actualUnpacked = [];
    for (const dir of UNPACKED_TOP_LEVEL_DIRS) {
      const dirPath = path.join(targetRoot, dir);
      const dirStat = await lstat(dirPath);
      if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) return false;
      const nested = await walkNonSymlinkFiles(dirPath, targetRoot);
      actualUnpacked.push(...nested);
    }
    actualUnpacked.sort(compareCodePoints);
    if (actualUnpacked.length !== expectedUnpacked.length) return false;
    for (let index = 0; index < expectedUnpacked.length; index += 1) {
      const [relative, expected] = expectedUnpacked[index];
      if (actualUnpacked[index] !== relative) return false;
      const filePath = path.join(targetRoot, relative);
      const fileStat = await stat(filePath);
      if (fileStat.size !== expected.bytes) return false;
      if ((await sha256File(filePath)).sha256 !== expected.sha256) return false;
    }
    return bundle;
  } catch {
    return false;
  }
}

async function writeDeterministicSitePackagesZip(sitePackagesRoot, sortedEntries, destinationZip) {
  const zip = new ZipFile();
  const writer = createWriteStream(destinationZip, { flags: "wx" });
  const hash = createHash("sha256");
  let archiveBytes = 0;

  const done = new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      writer.destroy();
      reject(error);
    };
    zip.on("error", fail);
    zip.outputStream.on("error", fail);
    writer.on("error", fail);
    writer.on("close", () => {
      if (settled) return;
      settled = true;
      resolve({ archiveBytes, archiveSha256: hash.digest("hex") });
    });
    zip.outputStream.on("data", (chunk) => {
      archiveBytes += chunk.length;
      hash.update(chunk);
      if (!writer.write(chunk)) {
        zip.outputStream.pause();
      }
    });
    writer.on("drain", () => {
      zip.outputStream.resume();
    });
    zip.outputStream.on("end", () => {
      writer.end();
    });
  });

  for (const entry of sortedEntries) {
    const sourceFile = path.join(sitePackagesRoot, ...entry.archiveName.split("/"));
    zip.addFile(sourceFile, entry.archiveName, {
      compress: false,
      mtime: deterministicDosMtime,
      mode: deterministicFileMode
    });
  }
  zip.end();
  return done;
}

async function pathExists(target) {
  try {
    await lstat(target);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

async function swapDirectoryAtomically(stagingRoot, targetRoot) {
  const backupRoot = `${targetRoot}-backup-${process.pid}-${Date.now()}`;
  const hadExisting = await pathExists(targetRoot);
  if (hadExisting) {
    await rename(targetRoot, backupRoot);
  }
  try {
    await rename(stagingRoot, targetRoot);
  } catch (error) {
    if (hadExisting) {
      await rename(backupRoot, targetRoot).catch(() => undefined);
    }
    throw error;
  }
  if (hadExisting) {
    await rm(backupRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  }
}

export async function bundleMemoryRuntime({
  sourceRoot = defaultSourceRoot,
  targetRoot = defaultTargetRoot,
  force = false,
  enforceProjectCache = sourceRoot === defaultSourceRoot && targetRoot === defaultTargetRoot
} = {}) {
  const resolvedSource = path.resolve(sourceRoot);
  const resolvedTarget = path.resolve(targetRoot);
  if (enforceProjectCache) {
    assertDefaultCachePath(resolvedSource);
    assertDefaultCachePath(resolvedTarget);
  }

  const sourceStat = await lstat(resolvedSource);
  if (!sourceStat.isDirectory() || sourceStat.isSymbolicLink() || await realpath(resolvedSource) !== resolvedSource) {
    throw new Error("Prepared memory runtime directory is missing or unsafe.");
  }

  const manifestPath = path.join(resolvedSource, "runtime-manifest.json");
  const manifestStat = await lstat(manifestPath);
  if (!manifestStat.isFile() || manifestStat.isSymbolicLink()) {
    throw new Error("Prepared memory runtime manifest is missing or unsafe.");
  }
  const manifestRaw = await readFile(manifestPath);
  const manifestSha256 = createHash("sha256").update(manifestRaw).digest("hex");
  const manifest = JSON.parse(manifestRaw.toString("utf8"));
  if (manifest?.schemaVersion !== 1 || typeof manifest.assetId !== "string" || !manifest.assetId) {
    throw new Error("Prepared memory runtime manifest is invalid.");
  }

  const digest = computeSitePackagesDigest(manifest.files);
  if (digest.fileCount === 0) {
    throw new Error("Prepared memory runtime manifest contains no site-packages entries.");
  }

  if (!force) {
    const existingBundle = await isPackagedOutputUpToDate(resolvedTarget, manifest, manifestSha256, digest);
    if (existingBundle) {
      return { reused: true, bundle: existingBundle, targetRoot: resolvedTarget };
    }
  }

  const sitePackagesRoot = path.join(resolvedSource, "site-packages");
  const sitePackagesStat = await lstat(sitePackagesRoot);
  if (!sitePackagesStat.isDirectory() || sitePackagesStat.isSymbolicLink()) {
    throw new Error("Prepared memory site-packages directory is missing or unsafe.");
  }
  const actualSitePackageFiles = (await walkNonSymlinkFiles(sitePackagesRoot)).sort(compareCodePoints);
  if (
    actualSitePackageFiles.length !== digest.entries.length ||
    actualSitePackageFiles.some((name, index) => name !== digest.entries[index].archiveName)
  ) {
    throw new Error("Prepared site-packages directory does not match runtime-manifest.json.");
  }

  const stagingRoot = `${resolvedTarget}-staging-${process.pid}-${Date.now()}`;
  await rm(stagingRoot, { recursive: true, force: true });
  await mkdir(stagingRoot, { recursive: true });
  try {
    for (const dir of UNPACKED_TOP_LEVEL_DIRS) {
      await copyTreeStrictly(path.join(resolvedSource, dir), path.join(stagingRoot, dir));
    }
    await cp(manifestPath, path.join(stagingRoot, "runtime-manifest.json"), {
      force: false,
      errorOnExist: true
    });
    const archivePath = path.join(stagingRoot, SITE_PACKAGES_ARCHIVE_NAME);
    const { archiveBytes, archiveSha256 } = await writeDeterministicSitePackagesZip(
      sitePackagesRoot,
      digest.entries,
      archivePath
    );

    const bundle = {
      schemaVersion: 1,
      assetId: manifest.assetId,
      archiveName: SITE_PACKAGES_ARCHIVE_NAME,
      compression: "store",
      manifestSha256,
      sitePackagesSha256: digest.sitePackagesSha256,
      archiveBytes,
      archiveSha256,
      fileCount: digest.fileCount,
      totalBytes: digest.totalBytes
    };
    await writeFile(
      path.join(stagingRoot, SITE_PACKAGES_BUNDLE_FILE),
      `${JSON.stringify(bundle, null, 2)}\n`,
      "utf8"
    );
    await swapDirectoryAtomically(stagingRoot, resolvedTarget);
    return { reused: false, bundle, targetRoot: resolvedTarget };
  } catch (error) {
    await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

function readArg(flag) {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(scriptPath)) {
  const sourceArg = readArg("--source");
  const targetArg = readArg("--target");
  const force = process.argv.includes("--force");
  bundleMemoryRuntime({
    sourceRoot: sourceArg ? path.resolve(sourceArg) : defaultSourceRoot,
    targetRoot: targetArg ? path.resolve(targetArg) : defaultTargetRoot,
    force,
    enforceProjectCache: !sourceArg && !targetArg
  })
    .then(({ reused, bundle }) => {
      const action = reused ? "reused" : "built";
      console.log(
        `Packaged memory runtime ${action} (${bundle.fileCount} site-packages files, ` +
        `${bundle.archiveBytes} archive bytes, sha256=${bundle.archiveSha256.slice(0, 16)}...).`
      );
    })
    .catch((error) => {
      console.error(
        `Memory runtime bundling failed: ${error instanceof Error ? error.message : String(error)}`
      );
      process.exit(1);
    });
}
