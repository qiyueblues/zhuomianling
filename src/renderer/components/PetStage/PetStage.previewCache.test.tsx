import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PetDefinition } from "../../../shared/types/pet";
import { PetStage } from "./PetStage";

function createPet(overrides: Partial<PetDefinition> = {}): PetDefinition {
  return {
    id: "preview-test-pet",
    name: "预览测试桌宠",
    description: "验证主页静态预览图缓存",
    modelPath: "pet-resource://local/preview-test-pet/live2d/model.model3.json",
    avatar: "预",
    live2dSettings: {
      format: "cubism4-5",
      entryFileName: "model.model3.json",
      textureCount: 1,
      motionCount: 0,
      expressionCount: 0
    },
    personaPrompt: "",
    capabilities: {
      chat: false,
      voiceOutput: false,
      subtitles: true
    },
    details: {
      role: "测试角色",
      personality: "用于验证静态缓存预览。",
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
    subtitleStyle: { tone: "soft" },
    ...overrides
  };
}

function renderStage(pet: PetDefinition): string {
  return renderToStaticMarkup(
    <PetStage
      pet={pet}
      isActive={false}
      petWindowState={{ visible: false, clickThrough: false }}
      onActivate={vi.fn()}
      onDeactivate={vi.fn()}
      onEditPet={vi.fn()}
      onOpenMemoryBook={vi.fn()}
      onDeletePet={vi.fn()}
      onCloseDetails={vi.fn()}
      onPreviewImageCached={vi.fn()}
    />
  );
}

describe("PetStage static preview image cache", () => {
  it("renders only the cached static image without mounting Live2DCanvas when previewImage exists", () => {
    const previewUrl =
      "pet-resource://local/preview-test-pet/assets/live2d-preview-v1-0123456789abcdef.png";
    const markup = renderStage(createPet({ previewImage: previewUrl }));

    expect(markup).toContain("stageLive2dPreviewImage");
    expect(markup).toContain(previewUrl);
    expect(markup).not.toContain("live2dHost");
    expect(markup).not.toContain("live2dCanvas");
  });

  it("falls back to mounting Live2DCanvas once when previewImage is missing", () => {
    const markup = renderStage(createPet({ previewImage: undefined }));

    expect(markup).toContain("live2dHost");
    expect(markup).toContain("live2dCanvas");
    expect(markup).not.toContain("stageLive2dPreviewImage");
  });

  it("shows the model placeholder when the pet has no usable Live2D model", () => {
    const markup = renderStage(createPet({ modelPath: "", previewImage: undefined }));

    expect(markup).toContain("stageModelPlaceholder");
    expect(markup).not.toContain("live2dCanvas");
    expect(markup).not.toContain("stageLive2dPreviewImage");
  });
});
