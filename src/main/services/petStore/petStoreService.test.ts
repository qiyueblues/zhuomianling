import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PET_STORE_ENDPOINT_URL } from "../../../shared/validation/petStore";
import { resetPetStoreEndpointCache } from "./petStoreEndpoint";
import * as signatureModule from "./petStoreSignature";

let tempRoot = "";
vi.mock("electron", () => ({
  app: { getPath: () => tempRoot, getVersion: () => "1.6.1" }
}));

import {
  cancelOnlinePetDownload,
  cleanupInterruptedPetStoreDownloads,
  deleteCachedOnlinePet,
  downloadAndBeginOnlinePetImport,
  downloadOnlinePet,
  getOnlinePetCover,
  getPetStoreState,
  installCachedOnlinePet,
  listOnlinePets,
  resetPetStoreServiceStateForTests
} from "./petStoreService";

function createTestSignedResponse(
  privateKey: crypto.KeyObject,
  method: string,
  reqPath: string,
  payload: unknown,
  nowMs: number
): Response {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  const ts = String(Math.floor(nowMs / 1000));
  const hash = crypto.createHash("sha256").update(body).digest("hex");
  const sig = crypto
    .sign(null, Buffer.from(`${method}\n${reqPath}\n${ts}\n${hash}`, "utf8"), privateKey)
    .toString("base64");
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "X-Zml-Key-Id": "k1",
      "X-Zml-Timestamp": ts,
      "X-Zml-Signature": sig
    }
  });
}

describe("petStoreService", () => {
  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "zml-pet-store-"));
    resetPetStoreEndpointCache();
    resetPetStoreServiceStateForTests();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it("lists signed items, caches covers, downloads & verifies SHA-256, and cleans temp file", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    vi.spyOn(signatureModule, "verifySignedStoreResponse").mockImplementation((input) =>
      // Use real verifier with our ephemeral test keypair
      (signatureModule.verifySignedStoreResponse as unknown as { mockRestore?: () => void })
      && (() => {
        const hash = crypto.createHash("sha256").update(input.rawBody).digest("hex");
        const canonical = `${input.method}\n${input.path}\n${input.timestamp}\n${hash}`;
        const ok = crypto.verify(
          null,
          Buffer.from(canonical, "utf8"),
          pubPem,
          Buffer.from(input.signature ?? "", "base64")
        );
        if (!ok) throw new Error("在线桌宠库响应签名校验失败。");
      })()
    );

    const nowMs = Date.now();
    const pkgBytes = Buffer.from("PK\x03\x04valid-package-bytes", "utf8");
    const pkgSha = crypto.createHash("sha256").update(pkgBytes).digest("hex");
    let coverFetches = 0;

    const fakeFetch = (async (input: string | URL) => {
      const url = String(input);
      if (url === PET_STORE_ENDPOINT_URL) {
        return new Response(
          JSON.stringify({
            schemaVersion: 1,
            updatedAt: new Date(nowMs).toISOString(),
            mode: "server",
            server: {
              apiBase: "http://43.142.175.14:8082",
              telemetryEnabled: true,
              activeKeyId: "k1"
            }
          }),
          { status: 200 }
        );
      }
      if (url.startsWith("http://43.142.175.14:8082/api/v1/pet-store/items?")) {
        return createTestSignedResponse(
          privateKey,
          "GET",
          "/api/v1/pet-store/items",
          {
            query: { q: "", tag: "", sort: "popular", page: 1, pageSize: 20 },
            total: 1,
            items: [
              {
                slug: "demo-cat",
                name: "Demo Cat",
                version: "1.0.0",
                summary: "Test",
                description: "Desc",
                author: "Tester",
                licenseNote: "CC0",
                tags: ["Cubism4"],
                fileSize: pkgBytes.length,
                requiresAi: false,
                requiresGptSoVits: false,
                hasCustomTheme: false,
                minAppVersion: "1.6.1",
                downloadCount: 3,
                hasCover: true,
                coverUrl: "https://zhuomianling.oss-cn-beijing.aliyuncs.com/pet-store/covers/demo-cat/a.webp",
                updatedAt: new Date(nowMs).toISOString()
              }
            ]
          },
          nowMs
        );
      }
      if (url === "https://zhuomianling.oss-cn-beijing.aliyuncs.com/pet-store/covers/demo-cat/a.webp") {
        coverFetches += 1;
        return new Response(Buffer.from("webp-bytes"), {
          status: 200,
          headers: { "Content-Type": "image/webp" }
        });
      }
      if (url === "http://43.142.175.14:8082/api/v1/pet-store/items/demo-cat/ticket") {
        return createTestSignedResponse(
          privateKey,
          "POST",
          "/api/v1/pet-store/items/demo-cat/ticket",
          {
            slug: "demo-cat",
            version: "1.0.0",
            fileSize: pkgBytes.length,
            fileSha256: pkgSha,
            downloadUrl:
              "https://zhuomianling-packages.oss-cn-beijing.aliyuncs.com/packages/demo-cat/1.0.0/demo-cat-1.0.0.zmling?x-oss-expires=300",
            expiresAt: new Date(nowMs + 300_000).toISOString()
          },
          nowMs
        );
      }
      if (url.startsWith("https://zhuomianling-packages.oss-cn-beijing.aliyuncs.com/packages/demo-cat/")) {
        return new Response(pkgBytes, {
          status: 200,
          headers: { "Content-Length": String(pkgBytes.length) }
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    const listRes = await listOnlinePets({}, { fetchImpl: fakeFetch, nowMs: () => nowMs });
    expect(listRes.ok).toBe(true);
    expect(listRes.appVersion).toBe("1.6.1");
    expect(listRes.items[0]?.slug).toBe("demo-cat");
    expect(listRes.items[0]?.modelType).toBe("live2d");

    const cover1 = await getOnlinePetCover("demo-cat", { fetchImpl: fakeFetch });
    const cover2 = await getOnlinePetCover("demo-cat", { fetchImpl: fakeFetch });
    expect(cover1.ok).toBe(true);
    expect(cover1.dataUrl).toMatch(/^data:image\/webp;base64,/);
    expect(cover2.dataUrl).toBe(cover1.dataUrl);
    expect(coverFetches).toBe(1);

    let capturedPath = "";
    const beginImport = vi.fn(async (filePath: string) => {
      capturedPath = filePath;
      const diskBytes = await fs.readFile(filePath);
      expect(diskBytes.equals(pkgBytes)).toBe(true);
      return { ok: true, message: "ok", sessionId: "s-1", petName: "Demo Cat", requirements: { ai: false, gptSoVits: false } };
    });

    const stages: string[] = [];
    const dlRes = await downloadOnlinePet(
      "demo-cat",
      1,
      (p) => stages.push(p.stage),
      { fetchImpl: fakeFetch, nowMs: () => nowMs }
    );
    expect(dlRes.ok).toBe(true);
    expect(dlRes.cached?.slug).toBe("demo-cat");
    expect(dlRes.cached?.petName).toBe("Demo Cat");
    expect(stages).toContain("verifying");
    expect(stages).toContain("done");

    const stateAfterDownload = await getPetStoreState(1);
    expect(stateAfterDownload.activeDownload).toBeUndefined();
    expect(stateAfterDownload.cachedPackages).toHaveLength(1);
    expect(stateAfterDownload.cachedPackages[0]?.slug).toBe("demo-cat");

    const installRes = await installCachedOnlinePet("demo-cat", 1, { beginImport });
    expect(installRes.ok).toBe(true);
    expect(capturedPath).toContain(path.join("store-cache", "demo-cat.zmling"));
    // Cache remains intact until commit deletes it (so mid-import exit never requires re-downloading)
    await expect(fs.access(capturedPath)).resolves.toBeUndefined();

    const deleted = await deleteCachedOnlinePet("demo-cat");
    expect(deleted.ok).toBe(true);
    expect(deleted.deletedCount).toBe(1);
    expect(deleted.cachedPackages).toEqual([]);
    await expect(fs.access(capturedPath)).rejects.toThrow();
  });

  it("deletes temp file on SHA-256 mismatch and handles static-oss & disabled modes", async () => {
    const pkgBytes = Buffer.from("PK\x03\x04corrupted", "utf8");
    const fakeSha = "0".repeat(64);
    const fakeFetch = (async (input: string | URL) => {
      const url = String(input);
      if (url === PET_STORE_ENDPOINT_URL) {
        return new Response(
          JSON.stringify({
            schemaVersion: 1,
            updatedAt: new Date().toISOString(),
            mode: "static-oss",
            staticCatalog: {
              url: "https://zhuomianling.oss-cn-beijing.aliyuncs.com/pet-store/static-catalog.json"
            }
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/static-catalog.json")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                slug: "static-pet",
                name: "Static Pet",
                version: "1.0.0",
                summary: "Static",
                description: "",
                author: "A",
                licenseNote: "CC0",
                tags: ["Static"],
                fileSize: pkgBytes.length,
                fileSha256: fakeSha,
                packageUrl: "https://zhuomianling.oss-cn-beijing.aliyuncs.com/pet-store/packages/static-pet.zmling",
                requiresAi: false,
                requiresGptSoVits: false,
                hasCustomTheme: false,
                minAppVersion: "1.6.1",
                downloadCount: 1,
                updatedAt: new Date().toISOString()
              }
            ]
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/static-pet.zmling")) {
        return new Response(pkgBytes, { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const listRes = await listOnlinePets({}, { fetchImpl: fakeFetch });
    expect(listRes.ok).toBe(true);
    expect(listRes.mode).toBe("static-oss");

    const dlRes = await downloadAndBeginOnlinePetImport("static-pet", 2, () => undefined, {
      fetchImpl: fakeFetch
    });
    expect(dlRes.ok).toBe(false);
    expect(dlRes.message).toMatch(/SHA-256/);

    const petsDir = path.join(tempRoot, "pets");
    const cacheDir = path.join(tempRoot, "store-cache");
    const leftoverPets = await fs.readdir(petsDir).catch(() => []);
    const leftoverCache = await fs.readdir(cacheDir).catch(() => []);
    expect(leftoverPets.filter((name) => name.startsWith(".downloading-"))).toEqual([]);
    expect(leftoverCache.filter((name) => name.startsWith(".downloading-"))).toEqual([]);

    resetPetStoreEndpointCache();
    const disabledFetch = (async () =>
      new Response(
        JSON.stringify({
          schemaVersion: 1,
          updatedAt: new Date().toISOString(),
          mode: "disabled",
          notice: "维护中"
        }),
        { status: 200 }
      )) as unknown as typeof fetch;
    const disabledList = await listOnlinePets({ refresh: true }, { fetchImpl: disabledFetch });
    expect(disabledList.ok).toBe(true);
    expect(disabledList.mode).toBe("disabled");
    expect(disabledList.notice).toBe("维护中");
  });

  it("cleans only strict .downloading-* marker files and preserves completed store-cache archives", async () => {
    const petsDir = path.join(tempRoot, "pets");
    const cacheDir = path.join(tempRoot, "store-cache");
    await fs.mkdir(petsDir, { recursive: true });
    await fs.mkdir(cacheDir, { recursive: true });
    const safeId = "11111111-1111-4111-8111-111111111111";
    const unknownId = "22222222-2222-4222-8222-222222222222";
    const cacheTempId = "33333333-3333-4333-8333-333333333333";
    await fs.writeFile(
      path.join(petsDir, `.downloading-${safeId}.json`),
      JSON.stringify({ kind: "zmling-store-download", operationId: safeId })
    );
    await fs.writeFile(path.join(petsDir, `.downloading-${safeId}.zmling`), "partial");
    await fs.writeFile(
      path.join(petsDir, `.downloading-${unknownId}.json`),
      JSON.stringify({ kind: "other-kind", operationId: unknownId })
    );
    await fs.writeFile(path.join(petsDir, `.downloading-${unknownId}.zmling`), "keep");
    await fs.writeFile(
      path.join(cacheDir, `.downloading-${cacheTempId}.json`),
      JSON.stringify({ kind: "zmling-store-download", operationId: cacheTempId })
    );
    await fs.writeFile(path.join(cacheDir, `.downloading-${cacheTempId}.zmling`), "partial-cache");
    await fs.writeFile(path.join(cacheDir, "kept-pet.zmling"), "completed");

    await cleanupInterruptedPetStoreDownloads();

    await expect(fs.access(path.join(petsDir, `.downloading-${safeId}.zmling`))).rejects.toThrow();
    await expect(fs.access(path.join(cacheDir, `.downloading-${cacheTempId}.zmling`))).rejects.toThrow();
    await expect(fs.access(path.join(petsDir, `.downloading-${unknownId}.zmling`))).resolves.toBeUndefined();
    await expect(fs.access(path.join(cacheDir, "kept-pet.zmling"))).resolves.toBeUndefined();

    // Verify cancel on nonexistent download returns false
    expect(cancelOnlinePetDownload(999)).toEqual({ ok: false });
  });

  it("filters by modelType and blocks downloads requiring a newer appVersion", async () => {
    const pkgBytes = Buffer.from("PK\x03\x04vrm-package", "utf8");
    const fakeSha = crypto.createHash("sha256").update(pkgBytes).digest("hex");
    let pkgFetched = false;
    const fakeFetch = (async (input: string | URL) => {
      const url = String(input);
      if (url === PET_STORE_ENDPOINT_URL) {
        return new Response(
          JSON.stringify({
            schemaVersion: 1,
            updatedAt: new Date().toISOString(),
            mode: "static-oss",
            staticCatalog: {
              url: "https://zhuomianling.oss-cn-beijing.aliyuncs.com/pet-store/static-catalog.json"
            }
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/static-catalog.json")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                slug: "live2d-pet",
                name: "Live2D Pet",
                version: "1.0.0",
                summary: "2D",
                description: "",
                author: "A",
                licenseNote: "CC0",
                tags: [],
                modelType: "live2d",
                modelFormat: "cubism2",
                fileSize: pkgBytes.length,
                fileSha256: fakeSha,
                packageUrl: "https://zhuomianling.oss-cn-beijing.aliyuncs.com/pet-store/packages/live2d-pet.zmling",
                requiresAi: false,
                requiresGptSoVits: false,
                hasCustomTheme: false,
                minAppVersion: "1.6.1",
                downloadCount: 2,
                updatedAt: new Date().toISOString()
              },
              {
                slug: "future-vrm-pet",
                name: "Future VRM",
                version: "1.0.0",
                summary: "3D",
                description: "",
                author: "A",
                licenseNote: "CC0",
                tags: ["二次元"],
                modelType: "vrm",
                modelFormat: "vrm",
                fileSize: pkgBytes.length,
                fileSha256: fakeSha,
                packageUrl: "https://zhuomianling.oss-cn-beijing.aliyuncs.com/pet-store/packages/future-vrm-pet.zmling",
                requiresAi: false,
                requiresGptSoVits: false,
                hasCustomTheme: false,
                minAppVersion: "2.0.0",
                downloadCount: 5,
                updatedAt: new Date().toISOString()
              }
            ]
          }),
          { status: 200 }
        );
      }
      pkgFetched = true;
      return new Response(pkgBytes, { status: 200 });
    }) as typeof fetch;

    const list3d = await listOnlinePets({ modelType: "3d" }, { fetchImpl: fakeFetch });
    expect(list3d.ok).toBe(true);
    expect(list3d.items.map((item) => item.slug)).toEqual(["future-vrm-pet"]);
    expect(list3d.items[0]?.modelType).toBe("vrm");
    expect(list3d.items[0]?.modelFormat).toBe("vrm");

    const blocked = await downloadAndBeginOnlinePetImport("future-vrm-pet", 7, () => undefined, {
      fetchImpl: fakeFetch
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.message).toContain("v2.0.0");
    expect(pkgFetched).toBe(false);
  });
});
