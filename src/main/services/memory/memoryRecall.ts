import fs from "node:fs/promises";
import path from "node:path";
import type { AiChatMessage } from "../../../shared/types/ai";
import type {
  MemoryResult,
  MemoryRetrieveResponse,
  MemorySettings
} from "../../../shared/types/memory";
import { normalizeMemorySettings } from "../../../shared/validation/memory";
import { getLocalPetMemorySettings, listLocalPets } from "../config/petConfigStore";
import { MemoryIndexCoordinator } from "./MemoryIndexCoordinator";
import { MemoryLedger } from "./MemoryLedger";
import { MemoryRuntimeCacheManager } from "./memoryRuntimeCache";
import { MemoryService } from "./MemoryService";
import { MemorySidecarClient } from "./MemorySidecarClient";
import { MemuMemoryBackend } from "./MemuMemoryBackend";
import { ensureSafeMemoryChildDirectory, ensureSafeMemoryPaths } from "./memoryPaths";
import {
  buildMemoryRecallQuery,
  buildUntrustedMemoryContext,
  selectMemoryRecallItems,
  type MemoryRecallContextItem
} from "./memoryPrompt";

const recallDeadlineMs = 1_200;

export interface MemoryRecallDiagnostic {
  petId: string;
  stage: "settings" | "index" | "retrieve" | "sources" | "context";
  code: string;
  durationMs: number;
  recalledCount?: number;
}

export interface AiMemoryRecallResult {
  context?: string;
  recalledCount: number;
}

export interface AiMemoryRecallDependencies {
  getSettings(petId: string): Promise<MemorySettings | undefined>;
  synchronize(petId: string, signal: AbortSignal): Promise<void>;
  retrieve(
    petId: string,
    query: string,
    settings: MemorySettings,
    signal: AbortSignal
  ): Promise<MemoryResult<MemoryRetrieveResponse>>;
  openLedger?(petId: string): Promise<Pick<MemoryLedger, "get" | "getSourceConversation" | "close">>;
  onDiagnostic?(diagnostic: MemoryRecallDiagnostic): void;
  now?: () => number;
  deadlineMs?: number;
}

export class AiMemoryRecallService {
  constructor(private readonly dependencies: AiMemoryRecallDependencies) {}

  async recall(
    petId: string,
    messages: AiChatMessage[],
    signal: AbortSignal
  ): Promise<AiMemoryRecallResult> {
    const now = this.dependencies.now ?? (() => performance.now());
    const startedAt = now();
    const controller = new AbortController();
    let timedOut = false;
    let stage: MemoryRecallDiagnostic["stage"] = "settings";
    const onAbort = () => controller.abort(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort("memory-recall-timeout");
    }, this.dependencies.deadlineMs ?? recallDeadlineMs);

    const diagnose = (code: string, recalledCount?: number) => {
      this.dependencies.onDiagnostic?.({
        petId,
        stage,
        code,
        durationMs: Math.max(0, now() - startedAt),
        recalledCount
      });
    };

    try {
      const settings = normalizeMemorySettings(await this.dependencies.getSettings(petId));
      if (!settings.recallEnabled) return { recalledCount: 0 };
      const query = buildMemoryRecallQuery(messages);
      if (!query) return { recalledCount: 0 };

      stage = "index";
      await this.dependencies.synchronize(petId, controller.signal);
      if (controller.signal.aborted) throw new Error("recall-aborted");

      stage = "retrieve";
      const response = await this.dependencies.retrieve(petId, query, settings, controller.signal);
      if (!response.ok) {
        diagnose(timedOut ? "timeout" : response.error.code);
        return { recalledCount: 0 };
      }

      if (controller.signal.aborted) throw new Error("recall-aborted");
      let items: MemoryRecallContextItem[] = selectMemoryRecallItems(
        response.value.items.filter((item) => item.memory.petId === petId),
        settings
      );
      if (response.value.answerPolicy !== "unknown" && items.length && this.dependencies.openLedger) {
        stage = "sources";
        const ledger = await this.dependencies.openLedger(petId);
        try {
          if (controller.signal.aborted) throw new Error("recall-aborted");
          // The index selects candidates; the ledger owns current text, deletion and sources.
          items = items.flatMap((item) => {
            const memory = ledger.get(item.memory.id);
            if (!memory || memory.deletedAt || memory.petId !== petId) return [];
            const source = memory.sourceAvailable ? ledger.getSourceConversation(memory.id) : undefined;
            return [{ memory, score: item.score, source }];
          });
        } finally {
          ledger.close();
        }
      }
      if (controller.signal.aborted) throw new Error("recall-aborted");
      stage = "context";
      const context = buildUntrustedMemoryContext(
        items,
        settings,
        response.value.answerPolicy === "verified" && !items.length ? "unknown" : response.value.answerPolicy
      );
      diagnose("ok", context.includedCount);
      return { context: context.context, recalledCount: context.includedCount };
    } catch {
      diagnose(signal.aborted ? "canceled" : timedOut ? "timeout" : "unavailable");
      return { recalledCount: 0 };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    }
  }
}

export interface MemoryRecallRuntimeRoots {
  appPath: string;
  resourcesPath: string;
  runtimeCachePath?: string;
}

interface MemoryRuntimePaths {
  executablePath: string;
  sidecarRoot: string;
  dependencyRoots: string[];
  modelRoot: string;
}

export interface MemoryRuntimeComponents {
  service: MemoryService;
  normalizationService: MemoryService;
  coordinator: MemoryIndexCoordinator;
  backend: MemuMemoryBackend;
}

let runtimeRoots: MemoryRecallRuntimeRoots | undefined;
let componentsPromise: Promise<MemoryRuntimeComponents> | undefined;
const runtimeCacheManager = new MemoryRuntimeCacheManager();

export function configureMemoryRecallRuntime(roots: MemoryRecallRuntimeRoots): void {
  if (
    !path.isAbsolute(roots.appPath) ||
    !path.isAbsolute(roots.resourcesPath) ||
    (roots.runtimeCachePath !== undefined && !path.isAbsolute(roots.runtimeCachePath))
  ) {
    throw new Error("Memory recall runtime roots must be absolute.");
  }
  runtimeRoots = {
    appPath: path.resolve(roots.appPath),
    resourcesPath: path.resolve(roots.resourcesPath),
    runtimeCachePath: roots.runtimeCachePath ? path.resolve(roots.runtimeCachePath) : undefined
  };
}

async function isSafeRuntimePath(target: string, kind: "file" | "directory"): Promise<boolean> {
  try {
    const stat = await fs.lstat(target);
    return !stat.isSymbolicLink() && (kind === "file" ? stat.isFile() : stat.isDirectory());
  } catch {
    return false;
  }
}

function waitForPromiseOrAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(new Error("memory-runtime-aborted"));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error("memory-runtime-aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    );
  });
}

async function resolvePackagedRuntimePaths(roots: MemoryRecallRuntimeRoots): Promise<MemoryRuntimePaths | undefined> {
  const packagedRoot = path.join(roots.resourcesPath, "memory-sidecar");
  const executablePath = path.join(packagedRoot, "runtime", "python.exe");
  const sidecarRoot = path.join(packagedRoot, "sidecar");
  const modelRoot = path.join(packagedRoot, "model");
  if (
    !(await isSafeRuntimePath(executablePath, "file")) ||
    !(await isSafeRuntimePath(sidecarRoot, "directory")) ||
    !(await isSafeRuntimePath(modelRoot, "directory"))
  ) {
    return undefined;
  }
  if (await runtimeCacheManager.hasPackagedBundle(packagedRoot)) {
    if (!roots.runtimeCachePath) {
      throw new Error("Memory runtime cache path is not configured.");
    }
    const cachedSitePackages = await runtimeCacheManager.ensureSitePackagesReady(
      packagedRoot,
      roots.runtimeCachePath
    );
    if (!(await isSafeRuntimePath(cachedSitePackages, "directory"))) {
      throw new Error("Cached memory runtime dependencies are unavailable.");
    }
    return {
      executablePath,
      sidecarRoot,
      dependencyRoots: [cachedSitePackages],
      modelRoot
    };
  }
  const unpackedSitePackages = path.join(packagedRoot, "site-packages");
  if (await isSafeRuntimePath(unpackedSitePackages, "directory")) {
    return {
      executablePath,
      sidecarRoot,
      dependencyRoots: [unpackedSitePackages],
      modelRoot
    };
  }
  return undefined;
}

async function resolveRuntimePaths(): Promise<MemoryRuntimePaths> {
  if (!runtimeRoots) throw new Error("Memory recall runtime is not configured.");
  const packaged = await resolvePackagedRuntimePaths(runtimeRoots);
  if (packaged) return packaged;

  const developmentCandidate: MemoryRuntimePaths = {
    executablePath: path.join(runtimeRoots.appPath, ".cache", "memory-sidecar-python-3.13", "runtime", "python.exe"),
    sidecarRoot: path.join(runtimeRoots.appPath, "sidecar", "memory"),
    dependencyRoots: [
      path.join(runtimeRoots.appPath, ".cache", "memory-sidecar-python-3.13", "memu-1.5.1-site-packages"),
      path.join(runtimeRoots.appPath, ".cache", "memory-sidecar-python-3.13", "bge-onnx-site-packages")
    ],
    modelRoot: path.join(
      runtimeRoots.appPath,
      ".cache",
      "memory-sidecar-python-3.13",
      "production-bge-int8"
    )
  };
  const dependencySafety = await Promise.all(
    developmentCandidate.dependencyRoots.map((entry) => isSafeRuntimePath(entry, "directory"))
  );
  if (
    await isSafeRuntimePath(developmentCandidate.executablePath, "file") &&
    await isSafeRuntimePath(developmentCandidate.sidecarRoot, "directory") &&
    dependencySafety.every(Boolean) &&
    await isSafeRuntimePath(developmentCandidate.modelRoot, "directory")
  ) {
    return developmentCandidate;
  }
  throw new Error("Application-owned memory runtime is unavailable.");
}

export function scheduleMemoryRuntimePrewarm(): void {
  const roots = runtimeRoots;
  if (!roots?.runtimeCachePath) return;
  const packagedRoot = path.join(roots.resourcesPath, "memory-sidecar");
  const cacheRoot = roots.runtimeCachePath;
  void runtimeCacheManager
    .hasPackagedBundle(packagedRoot)
    .then((hasBundle) => (hasBundle ? runtimeCacheManager.ensureSitePackagesReady(packagedRoot, cacheRoot) : undefined))
    .catch(() => {
      console.warn("Memory runtime dependency prewarm deferred.");
    });
}

export async function prewarmMemoryRuntimeForEnabledPets(): Promise<boolean> {
  const roots = runtimeRoots;
  if (!roots?.runtimeCachePath) return false;
  const packagedRoot = path.join(roots.resourcesPath, "memory-sidecar");
  if (!(await runtimeCacheManager.hasPackagedBundle(packagedRoot))) return false;
  const pets = await listLocalPets();
  const anyEnabled = pets.some((pet) => {
    const settings = normalizeMemorySettings(pet.memorySettings);
    return settings.recallEnabled || settings.autoCaptureEnabled;
  });
  if (!anyEnabled) return false;
  await runtimeCacheManager.ensureSitePackagesReady(packagedRoot, roots.runtimeCachePath);
  return true;
}

export function shutdownMemoryRuntimePreparation(): Promise<void> {
  return runtimeCacheManager.shutdown();
}

export function resumeMemoryRuntimePreparation(): void {
  runtimeCacheManager.resume();
}

async function indexDirectoryForPet(petId: string): Promise<string> {
  const memoryPaths = await ensureSafeMemoryPaths(petId);
  return ensureSafeMemoryChildDirectory(memoryPaths.directory, "index");
}

async function createRuntimeComponents(): Promise<MemoryRuntimeComponents> {
  const runtime = await resolveRuntimePaths();
  const client = new MemorySidecarClient({
    executablePath: runtime.executablePath,
    sidecarRoot: runtime.sidecarRoot,
    dependencyRoots: runtime.dependencyRoots,
    modelRoot: runtime.modelRoot,
    startupTimeoutMs: 15_000,
    shutdownTimeoutMs: 5_000
  });
  const backend = new MemuMemoryBackend({ client, indexDirectoryForPet });
  return {
    service: new MemoryService(backend, { operationTimeoutMs: recallDeadlineMs }),
    normalizationService: new MemoryService(backend, { operationTimeoutMs: 60_000 }),
    backend,
    coordinator: new MemoryIndexCoordinator({
      backend,
      indexDirectoryForPet,
      modelFingerprint: backend.modelFingerprint
    })
  };
}

export function getRuntimeComponents(): Promise<MemoryRuntimeComponents> {
  if (!componentsPromise) {
    const pending = createRuntimeComponents();
    componentsPromise = pending;
    void pending.catch(() => {
      if (componentsPromise === pending) {
        componentsPromise = undefined;
      }
    });
  }
  return componentsPromise;
}

export function getExistingRuntimeComponents(): Promise<MemoryRuntimeComponents> | undefined {
  return componentsPromise;
}

const defaultRecallService = new AiMemoryRecallService({
  getSettings: getLocalPetMemorySettings,
  openLedger: (petId) => MemoryLedger.open(petId),
  async synchronize(petId, signal) {
    const components = await waitForPromiseOrAbort(getRuntimeComponents(), signal);
    const ledger = await MemoryLedger.open(petId);
    try {
      await components.coordinator.synchronize(ledger, signal);
    } finally {
      ledger.close();
    }
  },
  async retrieve(petId, query, settings, signal) {
    const components = await waitForPromiseOrAbort(getRuntimeComponents(), signal);
    return components.service.retrieve(petId, query, settings, signal);
  },
  onDiagnostic(diagnostic) {
    if (diagnostic.code === "ok") return;
    console.warn("Memory recall degraded.", diagnostic);
  }
});

export function recallMemoryForAi(
  petId: string,
  messages: AiChatMessage[],
  signal: AbortSignal
): Promise<AiMemoryRecallResult> {
  return defaultRecallService.recall(petId, messages, signal);
}
