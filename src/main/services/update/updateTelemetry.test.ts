import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { application, setTempRoot } = vi.hoisted(() => {
  let root = "";
  return {
    application: { isPackaged: false, getPath: () => root },
    setTempRoot: (next: string) => { root = next; }
  };
});
vi.mock("electron", () => ({ app: application }));

import { reportUpdateTelemetry, resetUpdateTelemetryCacheForTests } from "./updateTelemetry";

describe("updateTelemetry", () => {
  beforeEach(async () => {
    setTempRoot(await fs.mkdtemp(path.join(os.tmpdir(), "zml-telemetry-")));
    application.isPackaged = false;
    resetUpdateTelemetryCacheForTests();
  });

  afterEach(async () => {
    await fs.rm(application.getPath(), { recursive: true, force: true });
  });

  it("does nothing in development builds", async () => {
    const fetchSpy = vi.fn();
    await reportUpdateTelemetry(
      { appVersion: "1.6.1", mode: "installer", eventType: "check" },
      { fetchImpl: fetchSpy as unknown as typeof fetch }
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("posts anonymous UUID telemetry when packaged and silently swallows failures", async () => {
    application.isPackaged = true;
    const sentBodies: Array<Record<string, unknown>> = [];
    const fetchOk = (async (_url: string | URL, init?: RequestInit) => {
      sentBodies.push(JSON.parse(String(init?.body ?? "{}")));
      return new Response(JSON.stringify({ ok: true }), { status: 202 });
    }) as typeof fetch;

    const getEndpoint = async () => ({
      schemaVersion: 1 as const,
      updatedAt: new Date().toISOString(),
      mode: "server" as const,
      server: { apiBase: "http://43.142.175.14:8082", telemetryEnabled: true, activeKeyId: "k1" }
    });

    await reportUpdateTelemetry(
      { appVersion: "1.6.1", targetVersion: "1.6.2", mode: "installer", source: "oss", eventType: "download_ok" },
      { fetchImpl: fetchOk, getEndpoint }
    );

    expect(sentBodies).toHaveLength(1);
    expect(String(sentBodies[0].clientId)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );
    expect(sentBodies[0]).toMatchObject({
      appVersion: "1.6.1",
      targetVersion: "1.6.2",
      mode: "installer",
      source: "oss",
      eventType: "download_ok"
    });

    const failingFetch = (async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    await expect(
      reportUpdateTelemetry(
        { appVersion: "1.6.1", mode: "portable", eventType: "check" },
        { fetchImpl: failingFetch, getEndpoint }
      )
    ).resolves.toBeUndefined();
  });
});
