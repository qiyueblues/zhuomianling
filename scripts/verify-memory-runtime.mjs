import { createHash } from "node:crypto";
import { lstat, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yauzl from "yauzl";
import {
  PACKAGED_TOP_LEVEL_ENTRIES,
  SITE_PACKAGES_ARCHIVE_NAME,
  SITE_PACKAGES_BUNDLE_FILE,
  SITE_PACKAGES_PREFIX,
  UNPACKED_TOP_LEVEL_DIRS,
  computeSitePackagesDigest,
  sha256File
} from "./bundle-memory-runtime.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rootArgumentIndex = process.argv.indexOf("--root");
const packagedMode = process.argv.includes("--packaged");
const runtimeRoot = rootArgumentIndex >= 0
  ? path.resolve(process.argv[rootArgumentIndex + 1] ?? "")
  : path.join(projectRoot, ".cache", packagedMode ? "memory-sidecar-packaged" : "memory-sidecar-release");
const manifestPath = path.join(runtimeRoot, "runtime-manifest.json");
const maxRuntimeBytes = 250 * 1024 * 1024;
const maxRuntimeFiles = 8_000;
const expectedTopLevel = packagedMode
  ? PACKAGED_TOP_LEVEL_ENTRIES
  : new Set([
      "model",
      "runtime",
      "sidecar",
      "site-packages",
      "third-party-licenses",
      "runtime-manifest.json"
    ]);
const expectedModelFiles = new Set([
  "asset-manifest.json",
  "config.json",
  "onnx/model_int8.onnx",
  "special_tokens_map.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "vocab.txt"
]);
const forbiddenNames = new Set([
  "pet.local.json",
  "secure-secrets.json",
  "ai-connections.json",
  "speech.local.json",
  "ledger.sqlite3",
  "index.sqlite3",
  "model.safetensors",
  "model.fp32.onnx"
]);
const forbiddenSegments = new Set([
  "pets",
  "pending",
  "dead-letter",
  "wheelhouse",
  "__pycache__",
  ".git"
]);
const requiredPackages = new Map([
  ["memu-py", "1.5.1"],
  ["numpy", "2.5.1"],
  ["onnxruntime", "1.27.0"],
  ["tokenizers", "0.23.1"],
  ["flatbuffers", "25.12.19"]
]);
const requiredAssets = [
  "runtime/python.exe",
  "runtime/LICENSE.txt",
  "sidecar/desktop_pet_memory_sidecar/__main__.py",
  "site-packages/memu/__init__.py",
  "site-packages/onnxruntime/__init__.py",
  "site-packages/tokenizers/__init__.py",
  "site-packages/numpy/__init__.py",
  "site-packages/onnxruntime/ThirdPartyNotices.txt",
  "third-party-licenses/package-inventory.json",
  "third-party-licenses/ADDITIONAL-NOTICES.md",
  "third-party-licenses/PROJECT-NOTICE.txt",
  "third-party-licenses/PYTHON-LICENSE.txt",
  "third-party-licenses/standards/MIT.txt",
  "third-party-licenses/standards/Apache-2.0.txt",
  "third-party-licenses/standards/MPL-2.0.txt"
];

function relativeName(target) {
  return path.relative(runtimeRoot, target).replaceAll(path.sep, "/");
}

function assertAllowedRelativePath(relative) {
  const segments = relative.split("/");
  if (
    !relative ||
    relative.includes("\\") ||
    relative.includes("\0") ||
    relative.startsWith("/") ||
    relative.endsWith("/") ||
    segments.some((part) => !part || part === "." || part === ".." || part.includes(":"))
  ) {
    throw new Error(`unsafe runtime asset path: ${relative}`);
  }
  const lowerSegments = segments.map((part) => part.toLowerCase());
  if (lowerSegments.some((part) => forbiddenSegments.has(part))) {
    throw new Error(`private/development directory is forbidden: ${relative}`);
  }
  const baseName = lowerSegments[lowerSegments.length - 1];
  if (forbiddenNames.has(baseName)) {
    throw new Error(`private/development file is forbidden: ${relative}`);
  }
}

async function walk(root) {
  const files = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const target = path.join(root, entry.name);
    const relative = relativeName(target);
    if (entry.isSymbolicLink()) throw new Error(`symlink is forbidden: ${relative}`);
    assertAllowedRelativePath(relative);
    if (entry.isDirectory()) files.push(...await walk(target));
    else if (entry.isFile()) files.push(target);
    else throw new Error(`unsupported runtime asset type: ${relative}`);
  }
  return files;
}

async function verifySitePackagesArchive(archivePath, bundlePath, manifest, manifestSha256) {
  const bundleStat = await lstat(bundlePath);
  if (!bundleStat.isFile() || bundleStat.isSymbolicLink() || bundleStat.size > 8192) {
    throw new Error("Packaged site-packages bundle metadata is missing or unsafe.");
  }
  const bundle = JSON.parse(await readFile(bundlePath, "utf8"));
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
  if (
    !bundle ||
    typeof bundle !== "object" ||
    Array.isArray(bundle) ||
    Object.keys(bundle).some((key) => !allowedBundleKeys.has(key)) ||
    bundle.schemaVersion !== 1 ||
    bundle.assetId !== manifest.assetId ||
    bundle.archiveName !== SITE_PACKAGES_ARCHIVE_NAME ||
    bundle.compression !== "store" ||
    bundle.manifestSha256 !== manifestSha256
  ) {
    throw new Error("Packaged site-packages bundle metadata is incompatible.");
  }

  const digest = computeSitePackagesDigest(manifest.files);
  if (
    bundle.sitePackagesSha256 !== digest.sitePackagesSha256 ||
    bundle.fileCount !== digest.fileCount ||
    bundle.totalBytes !== digest.totalBytes ||
    !Number.isSafeInteger(bundle.archiveBytes) ||
    bundle.archiveBytes <= 0 ||
    bundle.archiveBytes > maxRuntimeBytes ||
    typeof bundle.archiveSha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(bundle.archiveSha256)
  ) {
    throw new Error("Packaged site-packages bundle metadata does not match runtime manifest.");
  }

  const archiveStat = await lstat(archivePath);
  if (!archiveStat.isFile() || archiveStat.isSymbolicLink() || archiveStat.size !== bundle.archiveBytes) {
    throw new Error("Packaged site-packages archive is missing or size mismatched.");
  }
  const actualArchive = await sha256File(archivePath);
  if (actualArchive.bytes !== bundle.archiveBytes || actualArchive.sha256 !== bundle.archiveSha256) {
    throw new Error("Packaged site-packages archive failed SHA-256 verification.");
  }

  const zip = await new Promise((resolve, reject) => {
    yauzl.open(
      archivePath,
      { lazyEntries: true, autoClose: false, validateEntrySizes: true, strictFileNames: true },
      (error, value) => (error || !value ? reject(error ?? new Error("Failed to open site-packages archive.")) : resolve(value))
    );
  });
  try {
    if (zip.entryCount !== digest.fileCount) {
      throw new Error("Packaged site-packages archive entry count does not match whitelist.");
    }
    const seen = new Set();
    let totalBytes = 0;
    await new Promise((resolve, reject) => {
      zip.on("error", reject);
      zip.on("end", resolve);
      zip.on("entry", (entry) => {
        void (async () => {
          const unixType = (entry.externalFileAttributes >>> 16) & 0xf000;
          if (
            (entry.generalPurposeBitFlag & 1) !== 0 ||
            entry.compressionMethod !== 0 ||
            (unixType !== 0 && unixType !== 0x8000)
          ) {
            throw new Error(`Unsafe archive entry flags or type: ${entry.fileName}`);
          }
          const relative = `${SITE_PACKAGES_PREFIX}${entry.fileName}`;
          assertAllowedRelativePath(relative);
          if (seen.has(relative)) {
            throw new Error(`Duplicate archive entry: ${relative}`);
          }
          seen.add(relative);
          const expected = manifest.files[relative];
          if (!expected) {
            throw new Error(`Unlisted archived runtime asset: ${relative}`);
          }
          if (entry.uncompressedSize !== expected.bytes) {
            throw new Error(`Archived runtime asset size mismatch: ${relative}`);
          }
          const stream = await new Promise((done, fail) => {
            zip.openReadStream(entry, (error, value) => (error || !value ? fail(error) : done(value)));
          });
          const hash = createHash("sha256");
          let bytes = 0;
          for await (const chunk of stream) {
            bytes += chunk.length;
            if (bytes > expected.bytes) {
              throw new Error(`Archived runtime asset exceeded declared size: ${relative}`);
            }
            hash.update(chunk);
          }
          if (bytes !== expected.bytes || hash.digest("hex") !== expected.sha256) {
            throw new Error(`Archived runtime asset failed hash verification: ${relative}`);
          }
          totalBytes += bytes;
          zip.readEntry();
        })().catch(reject);
      });
      zip.readEntry();
    });
    if (seen.size !== digest.fileCount || totalBytes !== digest.totalBytes) {
      throw new Error("Packaged site-packages archive totals do not match manifest.");
    }
    return { seen, totalBytes, archiveBytes: bundle.archiveBytes };
  } finally {
    zip.close();
  }
}

async function main() {
  const rootStat = await lstat(runtimeRoot);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw new Error("Prepared memory runtime is missing or unsafe.");
  }
  const topLevel = new Set((await readdir(runtimeRoot)).map((name) => name));
  if (
    topLevel.size !== expectedTopLevel.size ||
    [...topLevel].some((name) => !expectedTopLevel.has(name))
  ) throw new Error("Prepared memory runtime has unexpected top-level assets.");

  const manifestStat = await lstat(manifestPath);
  if (!manifestStat.isFile() || manifestStat.isSymbolicLink()) {
    throw new Error("Prepared memory runtime manifest is missing or unsafe.");
  }
  const manifestRaw = await readFile(manifestPath);
  const manifestSha256 = createHash("sha256").update(manifestRaw).digest("hex");
  const manifest = JSON.parse(manifestRaw.toString("utf8"));
  if (
    manifest.schemaVersion !== 1 ||
    manifest.assetId !== "zhuomianling-memory-sidecar-windows-x64-v1" ||
    manifest.platform !== "win32" ||
    manifest.architecture !== "x64" ||
    manifest.pythonVersion !== "3.13.7" ||
    manifest.python?.archiveSha256 !== "f6cca216a359be84797cabb54149ce5e062afb16cc7567eb7fc51cacb2d86b65" ||
    manifest.python?.runtimeFileSha256?.["python.exe"] !== "d932e5e2f324d57f392e8fd063dcf6d0185be8a664c57c6d24e7762ed02c28ca" ||
    manifest.python?.runtimeFileSha256?.["python313.dll"] !== "41ec4fc4e5bc8b207258590238f7f050b13fdfee84c4a7b1ecff6e945d031a10" ||
    manifest.python?.runtimeFileSha256?.["python313.zip"] !== "56ac04066d302e9ffe247af4f3333cfe55044fba163e5bcc5ef8698d9c54f9d5" ||
    manifest.dependencyLockSha256?.["pylock.toml"] !== "43ca1aa7b76dcbbec8e34909ec93afd043e0fd9e0121ea386525edb4ba607f2c" ||
    manifest.dependencyLockSha256?.["requirements.lock"] !== "0861967341ab42848179c1f1eb1b65354785a6a71e2b41ac10f63aca8e17e511" ||
    manifest.dependencyLockSha256?.["pyproject.toml"] !== "255f0e8996507a6f1c238e56a8ef1db1b7fc3ae205932147491d7cb3f9917347" ||
    manifest.model?.int8Sha256 !== "848c2ccd9277d9b36e830d1cc6c27644b78764b210d7409078d7db6f06b6ed20"
  ) throw new Error("Prepared memory runtime manifest is incompatible.");

  const modelManifest = JSON.parse(
    await readFile(path.join(runtimeRoot, "model", "asset-manifest.json"), "utf8")
  );
  if (
    modelManifest.source?.modelId !== "BAAI/bge-small-zh-v1.5" ||
    modelManifest.source?.revision !== "7999e1d3359715c523056ef9478215996d62a620" ||
    modelManifest.source?.declaredLicense !== "MIT" ||
    modelManifest.conversion?.producer !== "desktop-pet-memory-sidecar" ||
    modelManifest.output?.sha256 !== manifest.model.int8Sha256
  ) throw new Error("Prepared memory model was not produced from the approved official source.");

  const packageInventory = JSON.parse(
    await readFile(
      path.join(runtimeRoot, "third-party-licenses", "package-inventory.json"),
      "utf8"
    )
  );
  if (packageInventory.schemaVersion !== 1 || !Array.isArray(packageInventory.packages)) {
    throw new Error("Prepared memory package inventory is invalid.");
  }
  for (const [name, version] of requiredPackages) {
    if (!packageInventory.packages.some(
      (entry) => entry?.name?.toLowerCase() === name && entry?.version === version && entry?.license
    )) throw new Error(`Required memory package attribution is missing: ${name} ${version}`);
  }

  const allowedFiles = Object.keys(manifest.files ?? {});
  if (allowedFiles.length !== manifest.fileCount || manifest.fileCount > maxRuntimeFiles) {
    throw new Error("Prepared memory runtime file count does not match its whitelist.");
  }

  const unpackedFiles = [];
  if (packagedMode) {
    for (const dir of UNPACKED_TOP_LEVEL_DIRS) {
      const dirPath = path.join(runtimeRoot, dir);
      const dirStat = await lstat(dirPath);
      if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) {
        throw new Error(`Packaged memory runtime directory is missing or unsafe: ${dir}`);
      }
      unpackedFiles.push(...await walk(dirPath));
    }
  } else {
    unpackedFiles.push(...(await walk(runtimeRoot)).filter((file) => file !== manifestPath));
  }

  const verifiedRelatives = new Set();
  let totalBytes = 0;
  for (const file of unpackedFiles) {
    const relative = relativeName(file);
    if (!manifest.files[relative]) throw new Error(`Unlisted runtime asset: ${relative}`);
    const details = await stat(file);
    const expected = manifest.files[relative];
    totalBytes += details.size;
    if (details.size !== expected.bytes || (await sha256File(file)).sha256 !== expected.sha256) {
      throw new Error(`Runtime asset failed hash verification: ${relative}`);
    }
    verifiedRelatives.add(relative);
  }

  let archiveInfo;
  if (packagedMode) {
    archiveInfo = await verifySitePackagesArchive(
      path.join(runtimeRoot, SITE_PACKAGES_ARCHIVE_NAME),
      path.join(runtimeRoot, SITE_PACKAGES_BUNDLE_FILE),
      manifest,
      manifestSha256
    );
    for (const relative of archiveInfo.seen) {
      if (verifiedRelatives.has(relative)) {
        throw new Error(`Runtime asset appears both unpacked and archived: ${relative}`);
      }
      verifiedRelatives.add(relative);
    }
    totalBytes += archiveInfo.totalBytes;
  }

  if (verifiedRelatives.size !== manifest.fileCount || verifiedRelatives.size > maxRuntimeFiles) {
    throw new Error("Prepared memory runtime file count does not match its whitelist.");
  }
  if (totalBytes !== manifest.totalBytes || totalBytes > maxRuntimeBytes) {
    throw new Error("Prepared memory runtime size does not match its whitelist.");
  }

  const modelFiles = new Set(
    [...verifiedRelatives]
      .filter((name) => name.startsWith("model/"))
      .map((name) => name.slice("model/".length))
  );
  if (
    modelFiles.size !== expectedModelFiles.size ||
    [...modelFiles].some((name) => !expectedModelFiles.has(name))
  ) throw new Error("Prepared memory runtime contains an unapproved model asset.");

  for (const required of requiredAssets) {
    if (!verifiedRelatives.has(required)) {
      throw new Error(`Required memory runtime asset is missing: ${required}`);
    }
  }

  if (packagedMode) {
    console.log(
      `Packaged memory runtime audit passed (${unpackedFiles.length} unpacked files + ` +
      `${archiveInfo.seen.size} archived site-packages files, ${manifest.totalBytes} logical bytes, ` +
      `${archiveInfo.archiveBytes} archive bytes).`
    );
  } else {
    console.log(`Memory runtime audit passed (${manifest.fileCount} files, ${manifest.totalBytes} bytes).`);
  }
}

await main().catch((error) => {
  console.error(`Memory runtime audit failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
