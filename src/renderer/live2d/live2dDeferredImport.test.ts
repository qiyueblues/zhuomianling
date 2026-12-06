import { describe, expect, it, vi } from "vitest";

vi.mock("./live2dRuntime", () => {
  throw new Error("Cubism 4/5 must only load when a model is mounted.");
});
vi.mock("./live2dRuntimeV2", () => {
  throw new Error("Cubism 2 must only load when a model is mounted.");
});

describe("Live2D 按需加载模块边界", () => {
  it("Cubism Core 尚未注入时也能载入桌宠详情模块", async () => {
    Reflect.deleteProperty(globalThis, "Live2DCubismCore");

    await expect(import("../components/PetStage/PetStage")).resolves.toMatchObject({
      PetStage: expect.any(Function)
    });
  }, 15_000);

  it("打开基础信息编辑器时不执行任一 Live2D SDK", async () => {
    await expect(import("../components/PetEditor/PetEditor")).resolves.toMatchObject({
      PetEditor: expect.any(Function)
    });
  }, 15_000);
});
