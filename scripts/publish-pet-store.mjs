import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { readOssCredentials } from "./oss-publisher.mjs";

const require = createRequire(import.meta.url);
const yauzl = require("yauzl");

const REGION = "oss-cn-beijing";
const ENDPOINT = "https://oss-cn-beijing.aliyuncs.com";
const PUBLIC_BUCKET = "zhuomianling";
const PRIVATE_BUCKET = "zhuomianling-packages";
const SSH_HOST = "qiyue";
const REMOTE_ENV_FILE = "/etc/qiyue/zml-store.env";
const MAX_COVER_BYTES = 300 * 1024;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const VERSION_PATTERN = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

function parseArgs(argv) {
  const flags = new Map();
  let mode = "";
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (["--publish", "--status", "--stats", "--update-endpoint", "--export-static-catalog", "--help", "-h"].includes(token)) {
      if (mode) throw new Error(`只能指定一个主操作参数（冲突：${mode} 与 ${token}）`);
      mode = token;
      continue;
    }
    if (token.startsWith("--")) {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) throw new Error(`参数 ${token} 缺少值`);
      flags.set(token.slice(2), next);
      i += 1;
      continue;
    }
    throw new Error(`未识别的参数：${token}`);
  }
  return { mode, flags };
}

function usage() {
  console.log(`用法：npm.cmd run publish:pet-store -- <操作> [参数]

操作列表：
  --publish --package <file.zmling> --meta <meta.json> [--cover <image>]
  --status --slug <slug> --set <published|unlisted|draft>
  --stats [--days 30]
  --update-endpoint --mode <server|static-oss|disabled> [--api-base <url>] [--notice <text>]
  --export-static-catalog`);
}

function runSshAdminRequest(method, apiPath, bodyObj) {
  const py = `
import json, sys, urllib.error, urllib.request
from pathlib import Path

env = {}
for line in Path("${REMOTE_ENV_FILE}").read_text(encoding="utf-8").splitlines():
    s = line.strip()
    if "=" in s and not s.startswith("#"):
        k, v = s.split("=", 1)
        env[k] = v

token = env.get("ZML_ADMIN_TOKEN", "")
if not token:
    sys.stderr.write("Missing ZML_ADMIN_TOKEN on server\\n")
    sys.exit(2)

raw = sys.stdin.read().encode("utf-8")
headers = {"Authorization": f"Bearer {token}"}
if raw:
    headers["Content-Type"] = "application/json"

req = urllib.request.Request(f"http://127.0.0.1:18083{${JSON.stringify(apiPath)}}", data=raw if raw else None, headers=headers, method=${JSON.stringify(method)})
try:
    with urllib.request.urlopen(req, timeout=15) as resp:
        sys.stdout.write(resp.read().decode("utf-8"))
except urllib.error.HTTPError as e:
    sys.stderr.write(f"HTTP {e.code}: {e.read().decode('utf-8', errors='replace')}\\n")
    sys.exit(1)
`;
  const b64 = Buffer.from(py, "utf8").toString("base64");
  const remoteCmd = `sudo python3 -c "import base64; exec(base64.b64decode('${b64}').decode())"`;

  return new Promise((resolve, reject) => {
    const child = spawn("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", SSH_HOST, remoteCmd], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.once("error", reject);
    child.once("close", (code) => {
      const out = Buffer.concat(stdout).toString("utf8");
      const err = Buffer.concat(stderr).toString("utf8");
      if (code !== 0) {
        reject(new Error(`管理接口调用失败 (exit ${code}): ${err.trim() || out.trim()}`));
        return;
      }
      resolve(out ? JSON.parse(out) : {});
    });
    if (bodyObj !== undefined) {
      child.stdin.write(JSON.stringify(bodyObj));
    }
    child.stdin.end();
  });
}

function inspectZmlingPackage(filePath) {
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true, autoClose: false }, (err, zip) => {
      if (err || !zip) {
        reject(err ?? new Error("无法打开 .zmling 文件"));
        return;
      }
      let manifestJson;
      let petJson;
      const readEntry = (entry, maxBytes) =>
        new Promise((res, rej) => {
          zip.openReadStream(entry, (openErr, stream) => {
            if (openErr || !stream) return rej(openErr ?? new Error("无法读取压缩项"));
            const chunks = [];
            let size = 0;
            stream.on("data", (chunk) => {
              size += chunk.length;
              if (size > maxBytes) {
                stream.destroy(new Error(`包内 ${entry.fileName} 超出大小限制`));
                return;
              }
              chunks.push(chunk);
            });
            stream.once("error", rej);
            stream.once("end", () => res(Buffer.concat(chunks).toString("utf8")));
          });
        });

      zip.on("entry", async (entry) => {
        try {
          if (entry.fileName === "manifest.json") {
            manifestJson = JSON.parse(await readEntry(entry, 256 * 1024));
          } else if (entry.fileName === "pet.json") {
            petJson = JSON.parse(await readEntry(entry, 1024 * 1024));
          }
          zip.readEntry();
        } catch (e) {
          zip.close();
          reject(e);
        }
      });
      zip.once("error", (e) => { zip.close(); reject(e); });
      zip.once("end", () => {
        zip.close();
        if (!manifestJson || manifestJson.kind !== "zhuomianling-pet-package" || !petJson) {
          reject(new Error("无效的 .zmling 桌宠包：缺少 manifest.json 或 pet.json"));
          return;
        }
        const modelEntry = String(petJson.modelEntry || petJson.live2dEntry || "").trim();
        const explicitType = String(petJson.modelType || manifestJson.modelType || "").trim().toLowerCase();
        let modelType = "live2d";
        let modelFormat = "";
        if (explicitType === "vrm" || /\.vrm$/i.test(modelEntry)) {
          modelType = "vrm";
          modelFormat = "vrm";
        } else if (explicitType === "glb" || /\.(?:glb|gltf)$/i.test(modelEntry)) {
          modelType = "glb";
          modelFormat = "glb";
        } else if (/\.model3\.json$/i.test(modelEntry)) {
          modelFormat = "cubism4";
        } else if (/model\.json$/i.test(modelEntry)) {
          modelFormat = "cubism2";
        }
        resolve({
          requiresAi: Boolean(manifestJson.requirements?.ai),
          requiresGptSoVits: Boolean(manifestJson.requirements?.gptSoVits),
          hasCustomTheme: Boolean(petJson.uiSettings?.customTheme),
          modelType,
          modelFormat,
          petName: String(petJson.name || manifestJson.pet?.name || "")
        });
      });
      zip.readEntry();
    });
  });
}

async function hashFile(filePath) {
  const sha256 = crypto.createHash("sha256");
  const md5 = crypto.createHash("md5");
  let size = 0;
  for await (const chunk of fsSync.createReadStream(filePath)) {
    size += chunk.length;
    sha256.update(chunk);
    md5.update(chunk);
  }
  return { size, sha256: sha256.digest("hex"), md5: md5.digest("hex") };
}

function createOssClient(OSS, credentials, bucket) {
  return new OSS({
    region: REGION,
    bucket,
    endpoint: ENDPOINT,
    ...credentials,
    secure: true,
    authorizationV4: true,
    retryMax: 0,
    timeout: 300_000
  });
}

async function handlePublish(flags) {
  const pkgPath = flags.get("package");
  const metaPath = flags.get("meta");
  const coverPath = flags.get("cover");
  if (!pkgPath || !metaPath) throw new Error("必须提供 --package 和 --meta 参数。");

  const meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
  if (!SLUG_PATTERN.test(meta.slug ?? "")) throw new Error("meta.slug 无效（只允许小写字母、数字与连字符）。");
  if (!VERSION_PATTERN.test(meta.version ?? "")) throw new Error("meta.version 无效（需为 x.y.z）。");

  const inspected = await inspectZmlingPackage(pkgPath);
  const { size, sha256, md5 } = await hashFile(pkgPath);
  if (size <= 0) throw new Error("桌宠包为空文件。");

  const credentials = readOssCredentials();
  const { default: OSS } = await import("ali-oss");

  let coverUrl = "";
  if (coverPath) {
    const coverBytes = await fs.readFile(coverPath);
    if (coverBytes.length === 0 || coverBytes.length > MAX_COVER_BYTES) {
      throw new Error("封面图片大小必须在 1B - 300KiB 之间。");
    }
    const ext = path.extname(coverPath).toLowerCase();
    const mimeByExt = { ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg" };
    const contentType = mimeByExt[ext];
    if (!contentType) throw new Error("封面图片仅支持 webp / png / jpg 格式。");
    const coverHash12 = crypto.createHash("sha256").update(coverBytes).digest("hex").slice(0, 12);
    const coverMd5B64 = crypto.createHash("md5").update(coverBytes).digest("base64");
    const coverKey = `pet-store/covers/${meta.slug}/${coverHash12}${ext}`;
    const publicOss = createOssClient(OSS, credentials, PUBLIC_BUCKET);
    await publicOss.put(coverKey, coverBytes, {
      headers: {
        "Content-Type": contentType,
        "Content-MD5": coverMd5B64,
        "Cache-Control": "public, max-age=31536000, immutable"
      }
    });
    coverUrl = `https://${PUBLIC_BUCKET}.${REGION}.aliyuncs.com/${coverKey}`;
    console.log(`封面已上传：${coverUrl}`);
  }

  const objectKey = `packages/${meta.slug}/${meta.version}/${meta.slug}-${meta.version}.zmling`;
  const privateOss = createOssClient(OSS, credentials, PRIVATE_BUCKET);
  const pkgMd5B64 = Buffer.from(md5, "hex").toString("base64");
  await privateOss.put(objectKey, pkgPath, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-MD5": pkgMd5B64,
      "x-oss-meta-sha256": sha256
    }
  });
  const head = await privateOss.head(objectKey);
  if (Number(head.res.headers["content-length"]) !== size) {
    throw new Error("OSS 上传校验失败：文件大小不一致。");
  }
  console.log(`桌宠包已上传私有 OSS：${objectKey} (${size} bytes)`);

  const saved = await runSshAdminRequest("POST", "/internal/admin/pet-store/items", {
    slug: meta.slug,
    name: String(meta.name || inspected.petName).trim(),
    version: meta.version,
    summary: String(meta.summary || "").trim(),
    description: String(meta.description ?? meta.summary ?? "").trim(),
    author: String(meta.author || "匿名").trim(),
    licenseNote: String(meta.licenseNote || "仅限个人桌宠导入使用").trim(),
    tags: Array.isArray(meta.tags) ? meta.tags : [],
    modelType: String(meta.modelType || inspected.modelType || "live2d").trim().toLowerCase(),
    modelFormat: String(meta.modelFormat ?? inspected.modelFormat ?? "").trim().toLowerCase(),
    coverUrl,
    ossObjectKey: objectKey,
    fileSize: size,
    fileSha256: sha256,
    requiresAi: inspected.requiresAi,
    requiresGptSoVits: inspected.requiresGptSoVits,
    hasCustomTheme: inspected.hasCustomTheme,
    minAppVersion: String(meta.minAppVersion || "1.6.1"),
    status: String(meta.status || "published"),
    sortWeight: Number.isInteger(meta.sortWeight) ? meta.sortWeight : 0
  });
  console.log(`服务器目录已更新：${saved.slug} v${saved.version} [${saved.status}]`);
}

async function handleStatus(flags) {
  const slug = flags.get("slug");
  const status = flags.get("set");
  if (!SLUG_PATTERN.test(slug ?? "") || !["published", "unlisted", "draft"].includes(status ?? "")) {
    throw new Error("请提供有效的 --slug 和 --set <published|unlisted|draft>。");
  }
  const res = await runSshAdminRequest("PATCH", `/internal/admin/pet-store/items/${slug}/status`, { status });
  console.log(`状态已更新：${res.slug} -> ${res.status}`);
}

async function handleStats(flags) {
  const days = Number(flags.get("days") || "30");
  const clamped = Number.isInteger(days) && days >= 1 && days <= 90 ? days : 30;
  const stats = await runSshAdminRequest("GET", `/internal/admin/stats/overview?days=${clamped}`);
  console.log(`\n=== 桌面灵统计概览（近 ${stats.days} 天）===`);
  console.log("\n[桌宠下载]");
  if (!stats.petDownloads?.length) console.log("  暂无数据");
  else console.table(stats.petDownloads);
  console.log("[日活客户端]");
  if (!stats.dailyActive?.length) console.log("  暂无数据");
  else console.table(stats.dailyActive);
  console.log("[版本分布]");
  if (!stats.versionDistribution?.length) console.log("  暂无数据");
  else console.table(stats.versionDistribution);
  console.log("[更新漏斗]");
  if (!stats.updateFunnel?.length) console.log("  暂无数据");
  else console.table(stats.updateFunnel);
}

async function handleUpdateEndpoint(flags) {
  const mode = flags.get("mode");
  if (!["server", "static-oss", "disabled"].includes(mode ?? "")) {
    throw new Error("--mode 必须为 server | static-oss | disabled");
  }
  const credentials = readOssCredentials();
  const { default: OSS } = await import("ali-oss");
  const publicOss = createOssClient(OSS, credentials, PUBLIC_BUCKET);
  let current = {};
  try {
    const existing = await publicOss.get("pet-store/endpoint.json");
    current = JSON.parse(existing.content.toString("utf8"));
  } catch {
    current = {};
  }

  const nextEndpoint = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    mode,
    ...(flags.get("notice") ? { notice: flags.get("notice") } : {}),
    server: {
      apiBase: flags.get("api-base") || current.server?.apiBase || "http://43.142.175.14:8082",
      telemetryEnabled: current.server?.telemetryEnabled ?? true,
      activeKeyId: current.server?.activeKeyId || "k1"
    },
    staticCatalog: {
      url: `https://${PUBLIC_BUCKET}.${REGION}.aliyuncs.com/pet-store/static-catalog.json`
    }
  };
  await publicOss.put("pet-store/endpoint.json", Buffer.from(`${JSON.stringify(nextEndpoint, null, 2)}\n`, "utf8"), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache, max-age=60" }
  });
  console.log(`已更新 endpoint.json：mode=${mode}, apiBase=${nextEndpoint.server.apiBase}`);
}

async function handleExportStaticCatalog() {
  const items = await runSshAdminRequest("GET", "/internal/admin/pet-store/items");
  const published = (Array.isArray(items) ? items : []).filter((item) => item.status === "published");
  const catalog = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    items: published.map((item) => ({
      slug: item.slug,
      name: item.name,
      version: item.version,
      summary: item.summary,
      description: item.description,
      author: item.author,
      licenseNote: item.licenseNote,
      tags: item.tags,
      modelType: item.modelType || "live2d",
      modelFormat: item.modelFormat || "",
      fileSize: item.fileSize,
      fileSha256: item.fileSha256,
      packageUrl: `https://${PUBLIC_BUCKET}.${REGION}.aliyuncs.com/pet-store/${item.ossObjectKey}`,
      ...(item.coverUrl ? { coverUrl: item.coverUrl } : {}),
      requiresAi: item.requiresAi,
      requiresGptSoVits: item.requiresGptSoVits,
      hasCustomTheme: item.hasCustomTheme,
      minAppVersion: item.minAppVersion,
      downloadCount: item.downloadCount,
      updatedAt: item.updatedAt
    }))
  };
  const credentials = readOssCredentials();
  const { default: OSS } = await import("ali-oss");
  const publicOss = createOssClient(OSS, credentials, PUBLIC_BUCKET);
  await publicOss.put("pet-store/static-catalog.json", Buffer.from(`${JSON.stringify(catalog, null, 2)}\n`, "utf8"), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache, max-age=60" }
  });
  console.log(`已导出 ${catalog.items.length} 条记录到 pet-store/static-catalog.json。`);
  console.log("提示：若切到 static-oss 无服务器模式，请确认对应 .zmling 已同步至公开桶 pet-store/packages/。");
}

try {
  if (process.env.DEBUG || process.env.NODE_DEBUG) {
    throw new Error("请先关闭 DEBUG / NODE_DEBUG 环境变量后再运行发布脚本。");
  }
  const { mode, flags } = parseArgs(process.argv.slice(2));
  if (!mode || mode === "--help" || mode === "-h") {
    usage();
    process.exit(mode ? 0 : 1);
  }
  if (mode === "--publish") await handlePublish(flags);
  else if (mode === "--status") await handleStatus(flags);
  else if (mode === "--stats") await handleStats(flags);
  else if (mode === "--update-endpoint") await handleUpdateEndpoint(flags);
  else if (mode === "--export-static-catalog") await handleExportStaticCatalog();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
