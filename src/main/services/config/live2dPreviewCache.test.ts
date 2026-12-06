import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PetDefinition } from "../../../shared/types/pet";
import {
  createPortablePetDefinition,
  parsePortablePetDefinition
} from "../../../shared/validation/petPackage";

const electronMock = vi.hoisted(() => ({
  userDataPath: ""
}));

vi.mock("electron", () => ({
  app: {
    getPath: () => electronMock.userDataPath
  },
  net: {
    fetch: vi.fn()
  },
  protocol: {
    handle: vi.fn()
  }
}));

// Minimal valid 1x1 transparent PNG (67 bytes)
const validPngBuffer = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);
const validPngDataUrl = `data:image/png;base64,${validPngBuffer.toString("base64")}`;

let temporaryDirectory = "";

function createStoredPet(petId: string, modelPath: string): PetDefinition {
  return {
    schemaVersion: 1,
    id: petId,
    name: "测试桌宠",
    description: "预览图缓存测试",
    modelPath,
    personaPrompt: "",
    capabilities: {
      chat: false,
      voiceOutput: false,
      subtitles: true
    },
    details: {
      role: "",
      personality: "",
      scenes: [],
      features: []
    },
    uiSettings: {
      theme: "soft",
      clickThroughOpacity: 0.45,
      cursorFollowEnabled: true,
      desktopScale: 1
    },
    lines: {},
    subtitleStyle: { tone: "soft" }
  };
}

async function seedPetWithModel(petId: string, entryContent = '{"Version":3}'): Promise<{
  petDir: string;
  modelEntryPath: string;
  modelPath: string;
}> {
  const petDir = path.join(temporaryDirectory, "pets", petId);
  const live2dDir = path.join(petDir, "live2d");
  const modelEntryPath = path.join(live2dDir, "model.model3.json");
  const modelPath = `pet-resource://local/${encodeURIComponent(petId)}/live2d/model.model3.json`;

  await fs.mkdir(live2dDir, { recursive: true });
  await fs.writeFile(modelEntryPath, entryContent, "utf8");
  await fs.writeFile(
    path.join(petDir, "pet.local.json"),
    `${JSON.stringify(createStoredPet(petId, modelPath), null, 2)}\n`,
    "utf8"
  );

  return { petDir, modelEntryPath, modelPath };
}

beforeEach(async () => {
  temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "zhuomianling-live2d-preview-"));
  electronMock.userDataPath = temporaryDirectory;
  vi.resetModules();
});

afterEach(async () => {
  await fs.rm(temporaryDirectory, { recursive: true, force: true });
});

describe("Live2D static preview cache", () => {
  it("stays read-only on cache miss and resolves saved PNG snapshots by model fingerprint", async () => {
    const {
      clearLive2DPreviewSnapshots,
      resolveLive2DPreviewImageUrl,
      saveLocalPetLive2DPreviewSnapshot
    } = await import("./live2dPreviewCache");

    const { petDir, modelEntryPath, modelPath } = await seedPetWithModel("pet-a");
    const assetsDir = path.join(petDir, "assets");

    await expect(resolveLive2DPreviewImageUrl("pet-a", modelPath)).resolves.toBeUndefined();
    await expect(fs.stat(assetsDir)).rejects.toThrow();

    await fs.mkdir(assetsDir, { recursive: true });
    const avatarPath = path.join(assetsDir, "avatar-keep.png");
    const stalePreviewPath = path.join(assetsDir, "live2d-preview-v1-0000000000000000.png");
    await fs.writeFile(avatarPath, validPngBuffer);
    await fs.writeFile(stalePreviewPath, validPngBuffer);

    const saved = await saveLocalPetLive2DPreviewSnapshot({
      petId: "pet-a",
      modelPath,
      dataUrl: validPngDataUrl
    });

    expect(saved.ok).toBe(true);
    expect(saved.previewImage).toMatch(
      /^pet-resource:\/\/local\/pet-a\/assets\/live2d-preview-v1-[a-f0-9]{16}\.png$/
    );
    await expect(resolveLive2DPreviewImageUrl("pet-a", modelPath)).resolves.toBe(saved.previewImage);

    // Preserves avatar files while cleaning stale preview caches.
    await expect(fs.stat(avatarPath)).resolves.toBeDefined();
    await expect(fs.stat(stalePreviewPath)).rejects.toThrow();

    // Changing the model entry invalidates the cached preview fingerprint automatically.
    await fs.writeFile(modelEntryPath, '{"Version":3,"Updated":true}', "utf8");
    await expect(resolveLive2DPreviewImageUrl("pet-a", modelPath)).resolves.toBeUndefined();

    // Explicit cleanup removes preview files without touching avatars.
    await clearLive2DPreviewSnapshots("pet-a");
    const remainingFiles = await fs.readdir(assetsDir);
    expect(remainingFiles).toEqual(["avatar-keep.png"]);
  });

  it("rejects mismatched model paths, cross-pet URLs, and invalid PNG payloads", async () => {
    const { saveLocalPetLive2DPreviewSnapshot } = await import("./live2dPreviewCache");
    const { modelPath } = await seedPetWithModel("pet-a");
    await seedPetWithModel("pet-b");

    const wrongFormat = await saveLocalPetLive2DPreviewSnapshot({
      petId: "pet-a",
      modelPath,
      dataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/"
    });
    expect(wrongFormat.ok).toBe(false);

    const fakePng = await saveLocalPetLive2DPreviewSnapshot({
      petId: "pet-a",
      modelPath,
      dataUrl: `data:image/png;base64,${Buffer.from("not-a-real-png-header".repeat(6)).toString("base64")}`
    });
    expect(fakePng.ok).toBe(false);

    const crossPet = await saveLocalPetLive2DPreviewSnapshot({
      petId: "pet-a",
      modelPath: "pet-resource://local/pet-b/live2d/model.model3.json",
      dataUrl: validPngDataUrl
    });
    expect(crossPet.ok).toBe(false);

    const staleModel = await saveLocalPetLive2DPreviewSnapshot({
      petId: "pet-a",
      modelPath: "pet-resource://local/pet-a/live2d/other.model3.json",
      dataUrl: validPngDataUrl
    });
    expect(staleModel.ok).toBe(false);
  });

  it("never persists previewImage into pet.local.json or portable pet packages", async () => {
    const { writePetConfigFileAtomically } = await import("./petConfigPersistence");
    const { petDir, modelPath } = await seedPetWithModel("pet-a");
    const petWithPreview: PetDefinition = {
      ...createStoredPet("pet-a", modelPath),
      previewImage: "pet-resource://local/pet-a/assets/live2d-preview-v1-0123456789abcdef.png"
    };

    await writePetConfigFileAtomically("pet-a", petWithPreview);
    const writtenJson = JSON.parse(
      await fs.readFile(path.join(petDir, "pet.local.json"), "utf8")
    ) as Record<string, unknown>;
    expect(writtenJson).not.toHaveProperty("previewImage");

    const portable = createPortablePetDefinition(petWithPreview, "live2d/model.model3.json");
    expect(portable).not.toHaveProperty("previewImage");
    expect(() =>
      parsePortablePetDefinition({
        ...portable,
        previewImage: petWithPreview.previewImage
      })
    ).toThrow();
  });
});
