import type {
  PetStoreEndpointConfig,
  PetStoreMode,
  PetStoreModelFormat,
  PetStoreModelType,
  PetStoreModelTypeFilter
} from "../types/petStore";

export const PUBLIC_OSS_HOST = "zhuomianling.oss-cn-beijing.aliyuncs.com";
export const PRIVATE_OSS_HOST = "zhuomianling-packages.oss-cn-beijing.aliyuncs.com";
export const PET_STORE_ENDPOINT_URL =
  `https://${PUBLIC_OSS_HOST}/pet-store/endpoint.json`;

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const KEY_ID_PATTERN = /^[a-zA-Z0-9_-]{1,16}$/;
const MODES = new Set<PetStoreMode>(["server", "static-oss", "disabled"]);
const MODEL_TYPES = new Set<PetStoreModelType>(["live2d", "vrm", "glb"]);
const MODEL_FORMATS = new Set<PetStoreModelFormat>(["", "cubism2", "cubism4", "vrm", "glb"]);
const MODEL_TYPE_FILTERS = new Set<PetStoreModelTypeFilter>(["", "live2d", "vrm", "glb", "3d"]);
const SEMVER_CORE_PATTERN = /^(\d{1,8})\.(\d{1,8})\.(\d{1,8})(?:[-+].*)?$/;

export function normalizePetStoreModelType(value: unknown): PetStoreModelType {
  if (typeof value !== "string") return "live2d";
  const normalized = value.trim().toLowerCase() as PetStoreModelType;
  return MODEL_TYPES.has(normalized) ? normalized : "live2d";
}

export function normalizePetStoreModelFormat(value: unknown, modelType: PetStoreModelType): PetStoreModelFormat {
  if (typeof value !== "string") {
    return modelType === "live2d" ? "" : modelType;
  }
  const normalized = value.trim().toLowerCase() as PetStoreModelFormat;
  if (!MODEL_FORMATS.has(normalized)) {
    return modelType === "live2d" ? "" : modelType;
  }
  if (modelType === "live2d") {
    return normalized === "cubism2" || normalized === "cubism4" ? normalized : "";
  }
  return modelType;
}

export function isValidPetStoreModelTypeFilter(value: unknown): value is PetStoreModelTypeFilter {
  return typeof value === "string" && MODEL_TYPE_FILTERS.has(value as PetStoreModelTypeFilter);
}

function parseSemverCore(raw: string): [number, number, number] | null {
  const match = raw.trim().match(SEMVER_CORE_PATTERN);
  if (!match) return null;
  const parts: [number, number, number] = [
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10),
    Number.parseInt(match[3], 10)
  ];
  return parts.every((n) => Number.isSafeInteger(n) && n >= 0) ? parts : null;
}

export function compareSemverCore(a: string, b: string): number {
  const pa = parseSemverCore(a);
  const pb = parseSemverCore(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

export function isAppVersionSupported(currentVersion: string, minAppVersion: string): boolean {
  const minText = (minAppVersion || "").trim();
  if (!minText || minText === "0.0.0") return true;
  const currentText = (currentVersion || "").trim();
  if (!currentText) return true;
  const current = parseSemverCore(currentText);
  const min = parseSemverCore(minText);
  if (!current || !min) return true;
  return compareSemverCore(currentText, minText) >= 0;
}

export function isValidPetStoreSlug(value: unknown): value is string {
  return typeof value === "string" && SLUG_PATTERN.test(value);
}

export function isValidSha256Hex(value: unknown): value is string {
  return typeof value === "string" && SHA256_PATTERN.test(value);
}

function isPrivateIpv4Parts(parts: number[]): boolean {
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isDisallowedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    return true;
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    return isPrivateIpv4Parts(host.split(".").map(Number));
  }
  // Reject non-dotted integer / hex IPv4 forms (e.g. 2130706433, 0x7f000001)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) {
    return true;
  }
  if (host.includes(":")) {
    if (host === "::" || host === "::1") return true;
    const mappedDotted = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mappedDotted) {
      return isPrivateIpv4Parts(mappedDotted[1].split(".").map(Number));
    }
    const mappedHex = host.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
      const hi = Number.parseInt(mappedHex[1], 16);
      const lo = Number.parseInt(mappedHex[2], 16);
      return isPrivateIpv4Parts([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff]);
    }
    const firstHextet = Number.parseInt(host.split(":")[0] || "0", 16);
    if (Number.isFinite(firstHextet)) {
      if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
      if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    }
    return true;
  }
  return false;
}

export function assertAllowedApiBaseUrl(rawUrl: string): string {
  if (typeof rawUrl !== "string" || !rawUrl.trim() || rawUrl.length > 512) {
    throw new Error("在线桌宠库服务地址无效。");
  }
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("在线桌宠库服务地址协议无效。");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("在线桌宠库服务地址不能包含凭据或查询参数。");
  }
  if (isDisallowedHostname(parsed.hostname)) {
    throw new Error("在线桌宠库服务地址不允许指向本机或内网。");
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${normalizedPath}`;
}

function assertSafePathname(rawUrl: string, parsed: URL, requiredPrefix: string): string {
  const rawWithoutQuery = rawUrl.trim().split(/[?#]/, 1)[0] ?? "";
  const schemeEnd = rawWithoutQuery.indexOf("://");
  const pathStart = schemeEnd >= 0 ? rawWithoutQuery.indexOf("/", schemeEnd + 3) : -1;
  const rawPath = pathStart >= 0 ? rawWithoutQuery.slice(pathStart) : "";
  if (
    rawPath.includes("\\") ||
    /(?:^|\/)(?:\.|%2e){1,2}(?:\/|%2f|$)/i.test(rawPath) ||
    parsed.pathname.includes("\\")
  ) {
    throw new Error("OSS 资源路径包含非法分隔符或越界跳转。");
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(parsed.pathname);
  } catch {
    throw new Error("OSS 资源路径编码无效。");
  }
  if (decoded.includes("\\") || decoded.includes("\0")) {
    throw new Error("OSS 资源路径包含非法字符。");
  }
  const segments = decoded.split("/");
  if (segments.some((seg) => seg === "." || seg === "..")) {
    throw new Error("OSS 资源路径不允许越界跳转。");
  }
  if (!decoded.startsWith(requiredPrefix)) {
    throw new Error("OSS 资源路径超出允许前缀。");
  }
  return decoded;
}

export function assertAllowedOssPackageUrl(rawUrl: string, allowPublicBucket = false): string {
  if (typeof rawUrl !== "string" || !rawUrl.trim() || rawUrl.length > 2048) {
    throw new Error("桌宠包下载地址无效。");
  }
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== "https:" || parsed.port) {
    throw new Error("桌宠包下载地址必须使用标准 HTTPS。");
  }
  if (parsed.username || parsed.password || parsed.hash) {
    throw new Error("桌宠包下载地址格式不受信任。");
  }
  const host = parsed.hostname.toLowerCase();
  let prefix: string;
  if (host === PRIVATE_OSS_HOST) {
    prefix = "/packages/";
  } else if (allowPublicBucket && host === PUBLIC_OSS_HOST) {
    prefix = "/pet-store/packages/";
  } else {
    throw new Error("桌宠包下载域名不在白名单中。");
  }
  const decodedPath = assertSafePathname(rawUrl, parsed, prefix);
  if (!decodedPath.toLowerCase().endsWith(".zmling")) {
    throw new Error("桌宠包下载地址必须指向 .zmling 文件。");
  }
  return parsed.toString();
}

export function assertAllowedOssCoverUrl(rawUrl: string): string {
  if (typeof rawUrl !== "string" || !rawUrl.trim() || rawUrl.length > 512) {
    throw new Error("封面地址无效。");
  }
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== "https:" || parsed.port) {
    throw new Error("封面地址必须使用标准 HTTPS。");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("封面地址包含不被允许的参数。");
  }
  if (parsed.hostname.toLowerCase() !== PUBLIC_OSS_HOST) {
    throw new Error("封面地址不在允许的 OSS 域名中。");
  }
  const decodedPath = assertSafePathname(rawUrl, parsed, "/pet-store/covers/");
  if (!/\.(?:webp|png|jpe?g)$/i.test(decodedPath)) {
    throw new Error("封面图片格式不受支持。");
  }
  return parsed.toString();
}

export function parsePetStoreEndpointConfig(raw: unknown): PetStoreEndpointConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("在线桌宠库入口配置格式无效。");
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== 1) {
    throw new Error("不支持的在线桌宠库配置版本。");
  }
  if (typeof obj.updatedAt !== "string" || !Number.isFinite(Date.parse(obj.updatedAt))) {
    throw new Error("在线桌宠库配置更新时间无效。");
  }
  if (typeof obj.mode !== "string" || !MODES.has(obj.mode as PetStoreMode)) {
    throw new Error("在线桌宠库运行模式无效。");
  }
  const mode = obj.mode as PetStoreMode;
  const notice =
    typeof obj.notice === "string" && obj.notice.trim()
      ? obj.notice.trim().slice(0, 300)
      : undefined;

  let server: PetStoreEndpointConfig["server"];
  if (obj.server !== undefined) {
    if (!obj.server || typeof obj.server !== "object" || Array.isArray(obj.server)) {
      throw new Error("在线桌宠库 server 配置无效。");
    }
    const srv = obj.server as Record<string, unknown>;
    if (typeof srv.activeKeyId !== "string" || !KEY_ID_PATTERN.test(srv.activeKeyId)) {
      throw new Error("在线桌宠库签名密钥标识无效。");
    }
    server = {
      apiBase: assertAllowedApiBaseUrl(String(srv.apiBase ?? "")),
      telemetryEnabled: Boolean(srv.telemetryEnabled),
      activeKeyId: srv.activeKeyId
    };
  }

  let staticCatalog: PetStoreEndpointConfig["staticCatalog"];
  if (obj.staticCatalog !== undefined) {
    if (!obj.staticCatalog || typeof obj.staticCatalog !== "object" || Array.isArray(obj.staticCatalog)) {
      throw new Error("在线桌宠库静态清单配置无效。");
    }
    const sc = obj.staticCatalog as Record<string, unknown>;
    const parsedUrl = new URL(String(sc.url ?? ""));
    if (
      parsedUrl.protocol !== "https:" ||
      parsedUrl.port ||
      parsedUrl.username ||
      parsedUrl.password ||
      parsedUrl.search ||
      parsedUrl.hash ||
      parsedUrl.hostname.toLowerCase() !== PUBLIC_OSS_HOST
    ) {
      throw new Error("静态清单地址不在允许的 OSS 域名中。");
    }
    assertSafePathname(String(sc.url ?? ""), parsedUrl, "/pet-store/");
    staticCatalog = { url: parsedUrl.toString() };
  }

  if (mode === "server" && !server) {
    throw new Error("缺少 server 入口配置。");
  }
  if (mode === "static-oss" && !staticCatalog) {
    throw new Error("缺少 staticCatalog 入口配置。");
  }

  return {
    schemaVersion: 1,
    updatedAt: obj.updatedAt,
    mode,
    ...(notice ? { notice } : {}),
    ...(server ? { server } : {}),
    ...(staticCatalog ? { staticCatalog } : {})
  };
}
