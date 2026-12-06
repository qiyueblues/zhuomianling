import type { PetStoreEndpointConfig } from "../../../shared/types/petStore";
import { PET_STORE_ENDPOINT_URL, parsePetStoreEndpointConfig } from "../../../shared/validation/petStore";

const ENDPOINT_CACHE_TTL_MS = 10 * 60 * 1000;
const ENDPOINT_TIMEOUT_MS = 8_000;
const MAX_ENDPOINT_BYTES = 16 * 1024;

let cachedConfig: { config: PetStoreEndpointConfig; fetchedAtMs: number } | undefined;
let inflightPromise: Promise<PetStoreEndpointConfig> | undefined;

export function resetPetStoreEndpointCache(): void {
  cachedConfig = undefined;
  inflightPromise = undefined;
}

export async function readBoundedFetchBytes(
  response: Response,
  maxBytes: number,
  tooLargeMessage: string
): Promise<Buffer> {
  if (!response.body) {
    return Buffer.alloc(0);
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(tooLargeMessage);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

export async function getPetStoreEndpoint(options?: {
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
}): Promise<PetStoreEndpointConfig> {
  const now = (options?.nowMs ?? Date.now)();
  if (!options?.forceRefresh && cachedConfig && now - cachedConfig.fetchedAtMs < ENDPOINT_CACHE_TTL_MS) {
    return cachedConfig.config;
  }
  if (!options?.forceRefresh && inflightPromise) {
    return inflightPromise;
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const load = (async () => {
    const response = await fetchImpl(PET_STORE_ENDPOINT_URL, {
      method: "GET",
      redirect: "error",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(ENDPOINT_TIMEOUT_MS)
    });
    if (!response.ok) {
      throw new Error(`无法读取在线桌宠库入口配置（HTTP ${response.status}）。`);
    }
    const bytes = await readBoundedFetchBytes(
      response,
      MAX_ENDPOINT_BYTES,
      "在线桌宠库入口配置超出大小限制。"
    );
    const parsed = parsePetStoreEndpointConfig(JSON.parse(bytes.toString("utf8")));
    cachedConfig = { config: parsed, fetchedAtMs: (options?.nowMs ?? Date.now)() };
    return parsed;
  })().finally(() => {
    inflightPromise = undefined;
  });

  inflightPromise = load;
  return load;
}
