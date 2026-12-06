import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { app } from "electron";
import type { UpdateTelemetryEventType } from "../../../shared/types/petStore";
import { writeJsonFileAtomically } from "../config/durableJsonFile";
import { getPetStoreEndpoint } from "../petStore/petStoreEndpoint";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TELEMETRY_TIMEOUT_MS = 3_000;

let cachedClientId: string | undefined;

async function getOrCreateTelemetryClientId(): Promise<string> {
  if (cachedClientId) return cachedClientId;
  const filePath = path.join(app.getPath("userData"), "telemetry-id.json");
  try {
    const stat = await fs.stat(filePath);
    if (stat.isFile() && stat.size <= 1024) {
      const parsed = JSON.parse(await fs.readFile(filePath, "utf8")) as { clientId?: unknown };
      if (typeof parsed?.clientId === "string" && UUID_PATTERN.test(parsed.clientId)) {
        cachedClientId = parsed.clientId.toLowerCase();
        return cachedClientId;
      }
    }
  } catch {
    // Missing or unreadable file: generate a fresh anonymous random UUID.
  }

  const nextId = randomUUID();
  try {
    await writeJsonFileAtomically(filePath, { schemaVersion: 1, clientId: nextId });
  } catch {
    // Best-effort persistence; do not fail or block app updates.
  }
  cachedClientId = nextId;
  return nextId;
}

export function resetUpdateTelemetryCacheForTests(): void {
  cachedClientId = undefined;
}

export async function reportUpdateTelemetry(
  event: {
    appVersion: string;
    targetVersion?: string;
    mode: "installer" | "portable";
    source?: "oss" | "github";
    eventType: UpdateTelemetryEventType;
  },
  options?: {
    fetchImpl?: typeof fetch;
    getEndpoint?: typeof getPetStoreEndpoint;
  }
): Promise<void> {
  if (!app.isPackaged) {
    return;
  }
  try {
    const endpoint = await (options?.getEndpoint ?? getPetStoreEndpoint)();
    if (endpoint.mode !== "server" || !endpoint.server?.telemetryEnabled) {
      return;
    }
    const clientId = await getOrCreateTelemetryClientId();
    const fetchImpl = options?.fetchImpl ?? fetch;
    await fetchImpl(`${endpoint.server.apiBase}/api/v1/telemetry/update-event`, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        clientId,
        appVersion: event.appVersion,
        targetVersion: event.targetVersion ?? "",
        mode: event.mode,
        source: event.source ?? "",
        eventType: event.eventType
      }),
      signal: AbortSignal.timeout(TELEMETRY_TIMEOUT_MS)
    });
  } catch {
    // Fire-and-forget旁路统计: never fail, retry, or block update workflows.
  }
}
