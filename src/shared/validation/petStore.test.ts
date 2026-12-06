import { describe, expect, it } from "vitest";
import {
  assertAllowedApiBaseUrl,
  assertAllowedOssCoverUrl,
  assertAllowedOssPackageUrl,
  isValidPetStoreSlug,
  parsePetStoreEndpointConfig
} from "./petStore";

describe("petStore validation", () => {
  it("validates slugs strictly", () => {
    expect(isValidPetStoreSlug("demo-cat-1")).toBe(true);
    expect(isValidPetStoreSlug("../demo")).toBe(false);
    expect(isValidPetStoreSlug("DemoCat")).toBe(false);
    expect(isValidPetStoreSlug("")).toBe(false);
  });

  it("rejects loopback, private IP, and credential-bearing API base URLs", () => {
    expect(assertAllowedApiBaseUrl("http://43.142.175.14:8082/")).toBe("http://43.142.175.14:8082");
    expect(assertAllowedApiBaseUrl("https://store.zhuomianling.com/api")).toBe("https://store.zhuomianling.com/api");
    expect(() => assertAllowedApiBaseUrl("http://127.0.0.1:8082")).toThrow();
    expect(() => assertAllowedApiBaseUrl("http://localhost:8082")).toThrow();
    expect(() => assertAllowedApiBaseUrl("http://10.0.0.5:8082")).toThrow();
    expect(() => assertAllowedApiBaseUrl("http://192.168.1.10:8082")).toThrow();
    expect(() => assertAllowedApiBaseUrl("http://169.254.169.254/latest")).toThrow();
    expect(() => assertAllowedApiBaseUrl("http://user:pass@43.142.175.14:8082")).toThrow();
    expect(() => assertAllowedApiBaseUrl("file:///C:/temp")).toThrow();
  });

  it("enforces OSS bucket and prefix allowlists for packages and covers", () => {
    expect(
      assertAllowedOssPackageUrl(
        "https://zhuomianling-packages.oss-cn-beijing.aliyuncs.com/packages/demo/1.0.0/demo-1.0.0.zmling?x-oss-expires=300"
      )
    ).toContain("zhuomianling-packages");

    expect(() =>
      assertAllowedOssPackageUrl(
        "https://zhuomianling.oss-cn-beijing.aliyuncs.com/pet-store/packages/demo.zmling",
        false
      )
    ).toThrow();
    expect(
      assertAllowedOssPackageUrl(
        "https://zhuomianling.oss-cn-beijing.aliyuncs.com/pet-store/packages/demo.zmling",
        true
      )
    ).toContain("/pet-store/packages/demo.zmling");

    expect(() =>
      assertAllowedOssPackageUrl("https://evil.example.com/packages/demo.zmling", true)
    ).toThrow();
    expect(() =>
      assertAllowedOssPackageUrl(
        "https://zhuomianling-packages.oss-cn-beijing.aliyuncs.com/packages/demo/../evil.zmling"
      )
    ).toThrow();
    expect(() =>
      assertAllowedOssPackageUrl(
        "https://zhuomianling-packages.oss-cn-beijing.aliyuncs.com/packages/demo/demo.exe"
      )
    ).toThrow();

    expect(
      assertAllowedOssCoverUrl(
        "https://zhuomianling.oss-cn-beijing.aliyuncs.com/pet-store/covers/demo/abc.webp"
      )
    ).toContain("/pet-store/covers/demo/abc.webp");
    expect(() =>
      assertAllowedOssCoverUrl("https://zhuomianling.oss-cn-beijing.aliyuncs.com/updates/windows/x.png")
    ).toThrow();
  });

  it("parses valid endpoint configurations and rejects incomplete modes", () => {
    const parsed = parsePetStoreEndpointConfig({
      schemaVersion: 1,
      updatedAt: "2026-12-06T07:00:00.000Z",
      mode: "server",
      server: {
        apiBase: "http://43.142.175.14:8082",
        telemetryEnabled: true,
        activeKeyId: "k1"
      }
    });
    expect(parsed.mode).toBe("server");
    expect(parsed.server?.apiBase).toBe("http://43.142.175.14:8082");

    expect(() =>
      parsePetStoreEndpointConfig({
        schemaVersion: 1,
        updatedAt: "2026-12-06T07:00:00.000Z",
        mode: "server"
      })
    ).toThrow();
  });
});
