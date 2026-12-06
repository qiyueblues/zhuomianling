import crypto from "node:crypto";

const MAX_CLOCK_SKEW_SEC = 600;

export const PET_STORE_PUBLIC_KEYS: Readonly<Record<string, string>> = Object.freeze({
  k1: [
    "-----BEGIN PUBLIC KEY-----",
    "MCowBQYDK2VwAyEAqtj54+Ta2e28SLWa5nVp8afUTT0WHSlA2N1sCDLjnnA=",
    "-----END PUBLIC KEY-----"
  ].join("\n")
});

export interface VerifySignedResponseInput {
  method: string;
  path: string;
  keyId: string | null;
  timestamp: string | null;
  signature: string | null;
  rawBody: Buffer;
  nowMs?: number;
  publicKeys?: Readonly<Record<string, string>>;
}

export function verifySignedStoreResponse(input: VerifySignedResponseInput): void {
  const keys = input.publicKeys ?? PET_STORE_PUBLIC_KEYS;
  const keyId = input.keyId?.trim() ?? "";
  const tsText = input.timestamp?.trim() ?? "";
  const sigText = input.signature?.trim() ?? "";

  if (!keyId || !tsText || !sigText) {
    throw new Error("在线桌宠库响应缺少安全签名头。");
  }
  const publicKeyPem = keys[keyId];
  if (!publicKeyPem) {
    throw new Error("在线桌宠库使用了未识别的签名密钥。");
  }
  if (!/^\d{1,12}$/.test(tsText)) {
    throw new Error("在线桌宠库响应时间戳无效。");
  }
  const timestampSec = Number(tsText);
  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
  if (!Number.isSafeInteger(timestampSec) || Math.abs(nowSec - timestampSec) > MAX_CLOCK_SKEW_SEC) {
    throw new Error("在线桌宠库响应签名已过期或本机时间偏差过大。");
  }

  let sigBytes: Buffer;
  try {
    sigBytes = Buffer.from(sigText, "base64");
  } catch {
    throw new Error("在线桌宠库响应签名编码无效。");
  }
  if (sigBytes.length !== 64) {
    throw new Error("在线桌宠库响应签名长度无效。");
  }

  const bodyHash = crypto.createHash("sha256").update(input.rawBody).digest("hex");
  const canonical = `${input.method.toUpperCase()}\n${input.path}\n${tsText}\n${bodyHash}`;
  const valid = crypto.verify(
    null,
    Buffer.from(canonical, "utf8"),
    publicKeyPem,
    sigBytes
  );
  if (!valid) {
    throw new Error("在线桌宠库响应签名校验失败。");
  }
}
