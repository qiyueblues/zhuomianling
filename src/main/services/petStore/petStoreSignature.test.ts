import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifySignedStoreResponse } from "./petStoreSignature";

function makeSignedHeaders(
  privateKey: crypto.KeyObject,
  keyId: string,
  method: string,
  path: string,
  timestampSec: number,
  rawBody: Buffer
) {
  const hash = crypto.createHash("sha256").update(rawBody).digest("hex");
  const canonical = `${method}\n${path}\n${timestampSec}\n${hash}`;
  const sig = crypto.sign(null, Buffer.from(canonical, "utf8"), privateKey).toString("base64");
  return { keyId, timestamp: String(timestampSec), signature: sig };
}

describe("verifySignedStoreResponse", () => {
  it("verifies valid Ed25519 responses and rejects tampering, drift, or unknown keys", () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const publicKeys = { k1: pubPem };
    const body = Buffer.from(JSON.stringify({ total: 1, items: [] }), "utf8");
    const nowMs = 1_700_000_000_000;
    const tsSec = Math.floor(nowMs / 1000);
    const signed = makeSignedHeaders(privateKey, "k1", "GET", "/api/v1/pet-store/items", tsSec, body);

    expect(() =>
      verifySignedStoreResponse({
        method: "GET",
        path: "/api/v1/pet-store/items",
        ...signed,
        rawBody: body,
        nowMs,
        publicKeys
      })
    ).not.toThrow();

    expect(() =>
      verifySignedStoreResponse({
        method: "GET",
        path: "/api/v1/pet-store/items",
        ...signed,
        rawBody: Buffer.from(JSON.stringify({ total: 99, items: [] }), "utf8"),
        nowMs,
        publicKeys
      })
    ).toThrow(/签名校验失败/);

    expect(() =>
      verifySignedStoreResponse({
        method: "GET",
        path: "/api/v1/pet-store/items/other/ticket",
        ...signed,
        rawBody: body,
        nowMs,
        publicKeys
      })
    ).toThrow(/签名校验失败/);

    expect(() =>
      verifySignedStoreResponse({
        method: "GET",
        path: "/api/v1/pet-store/items",
        ...signed,
        rawBody: body,
        nowMs: nowMs + 601_000,
        publicKeys
      })
    ).toThrow(/过期/);

    expect(() =>
      verifySignedStoreResponse({
        method: "GET",
        path: "/api/v1/pet-store/items",
        ...signed,
        keyId: "unknown",
        rawBody: body,
        nowMs,
        publicKeys
      })
    ).toThrow(/未识别/);
  });
});
