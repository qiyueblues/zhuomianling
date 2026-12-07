import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("Live2D desktop scale integration", () => {
  it("keeps a fixed transparent stage host and drives model zoom smoothly via contentScale", async () => {
    const [windowSource, styleSource] = await Promise.all([
      readFile(new URL("../pet-window/PetWindow.tsx", import.meta.url), "utf8"),
      readFile(new URL("../pet-window/pet-window.css", import.meta.url), "utf8")
    ]);

    expect(windowSource).toContain("normalizePetDesktopScale");
    expect(windowSource).toContain('"--desktop-scale": desktopScale');
    expect(windowSource).toContain("contentScale={modelContentScale}");
    expect(windowSource).toContain("onVisibleBoundsChange={setModelVisibleBounds}");
    expect(styleSource).toMatch(/\.petWindowShell\s*{[^}]*width:\s*100%/s);
    expect(styleSource).not.toContain("width: min(100%, 380px)");
    expect(styleSource).toMatch(/\.petDragSurface\s*{[^}]*align-items:\s*end/s);
    expect(styleSource).toMatch(/\.live2dHost\s*{[^}]*width:\s*82%[^}]*height:\s*88%/s);
  });

  it("resizes and scales the existing runtime without adding scale to load dependencies", async () => {
    const source = await readFile(new URL("./Live2DCanvas.tsx", import.meta.url), "utf8");

    expect(source).toContain("new ResizeObserver");
    expect(source).toContain("model.resize()");
    expect(source).toContain("getRightFaceAnchorClientPoint()");
    expect(source).toContain("getVisibleBoundsClientRect()");
    expect(source).toContain("modelRef.current?.setContentScale(contentScale)");
    expect(source).toContain("onRightFaceAnchorChangeRef.current?.(");
    expect(source).toContain("onVisibleBoundsChangeRef.current?.(");
    expect(source).toContain("}, [autoIdle, fitMode, modelPath, neutralPreview]);");
    expect(source).not.toContain("desktopScale");
    const resizeSection = source.slice(
      source.indexOf("new ResizeObserver"),
      source.indexOf("resizeObserver.observe(host)")
    );
    expect(resizeSection).not.toContain("requestAnimationFrame");
  });

  it("keeps CSS size, backing store, synchronous redraw, damped scaling, and visible-bottom fitting in both runtimes", async () => {
    const [cubism45, cubism2] = await Promise.all([
      readFile(new URL("./live2dRuntime.ts", import.meta.url), "utf8"),
      readFile(new URL("./live2dRuntimeV2.ts", import.meta.url), "utf8")
    ]);

    for (const source of [cubism45, cubism2]) {
      expect(source).toContain("parent?.clientWidth");
      expect(source).toContain("parent?.clientHeight");
      expect(source).toContain("this.canvas.width = nextWidth");
      expect(source).toContain("this.canvas.height = nextHeight");
      expect(source).toContain("bufferResized");
      expect(source).toContain("setContentScale(");
      expect(source).toContain("stepContentScale(");
      expect(source).toContain("getVisibleBoundsClientRect()");
      expect(source).toContain("stageBottomPaddingPixels");
      expect(source).toContain("this.modelBounds = this.measureModelBounds()");
      expect(source).toContain("getRightFaceAnchorClientPoint()");
      expect(source).toContain("projectRightFaceAnchorToClientPoint(");
      expect(source).toContain("projectModelBoundsToClientRect(");
    }
    expect(cubism45).toContain("if (bufferResized && !this.disposed && !this.webglLost)");
    expect(cubism45).toContain("this.draw();");
    expect(cubism2).toContain("if (redraw && bufferResized && !this.disposed && this.baseModel.live2DModel)");
    expect(cubism2).toContain("this.drawCurrentFrame(this.baseModel.live2DModel);");
  });

  it("keeps drag, click-through, chat, subtitles and the radial menu mounted around scaling", async () => {
    const source = await readFile(
      new URL("../pet-window/PetWindow.tsx", import.meta.url),
      "utf8"
    );

    expect(source).toContain("useWindowDrag({");
    expect(source).toContain("useWindowInteractiveRegion({");
    expect(source).toContain("clickThrough: state.clickThrough");
    expect(source).toContain("<Subtitle state={subtitle.state}");
    expect(source).toContain("anchor={rightFaceAnchor}");
    expect(source).toContain("onRightFaceAnchorChange={setRightFaceAnchor}");
    expect(source).toContain('className={chatCollapsed ? "petChatPanel collapsed" : "petChatPanel"}');
    expect(source).toContain("left: chatPanelPosition.left");
    expect(source).toContain("bottom: chatPanelPosition.bottom");
    expect(source).toContain("onPointerDown={startChatPanelDrag}");
    expect(source).toContain("onPointerMove={moveChatPanelDrag}");
    expect(source).toContain("onPointerUp={endChatPanelDrag}");
    expect(source).toContain("onPointerCancel={endChatPanelDrag}");
    expect(source).toContain("onContextMenu={showRadialMenu}");
    expect(source).toContain("<RadialPetMenu");
    expect(source).not.toContain("key={desktopScale}");
    expect(source).not.toContain("key={rightFaceAnchor");
  });

  it("uses main-process cursor tracking to recover the unlock control while click-through is active", async () => {
    const source = await readFile(
      new URL("../pet-window/PetWindow.tsx", import.meta.url),
      "utf8"
    );
    const cursorSubscription = source.slice(
      source.indexOf("petWindow.onCursorMoved"),
      source.indexOf("const idleTimerRef")
    );

    expect(cursorSubscription).toContain("isPointInsideElement(windowPoint, petArea)");
    expect(cursorSubscription).toContain("isPointInsideElement(windowPoint, clickThroughButton)");
    expect(cursorSubscription).toContain("updatePointerRegionFromCursorRef.current(");
    expect(source).toContain("clickThroughControlVisible");
    expect(cursorSubscription).toContain("setClickThroughControlInteractive(");
    expect(source).not.toContain('window.addEventListener("mousemove", handleMouseMove)');
  });

  it("saves all quick actions together and broadcasts the result to the active pet window", async () => {
    const [panelSource, ipcSource, windowSource] = await Promise.all([
      readFile(
        new URL("../components/PetEditor/QuickActionsPanel.tsx", import.meta.url),
        "utf8"
      ),
      readFile(new URL("../../main/ipc.ts", import.meta.url), "utf8"),
      readFile(new URL("../../main/petWindow.ts", import.meta.url), "utf8")
    ]);

    expect(panelSource).toContain("clickThroughOpacity: selectedOpacity");
    expect(panelSource).toContain("cursorFollowEnabled,");
    expect(panelSource).toContain("desktopScale: selectedDesktopScale");
    expect(ipcSource).toContain('handle("pet-config:save-ui-settings"');
    expect(ipcSource).toContain("updateCurrentPetWindowPayload({");
    expect(ipcSource).toContain('"pet-config:changed",');
    expect(ipcSource).toContain("isPetWindowWebContents(targetWindow.webContents) ? runtimePet : publicPet");
    expect(windowSource).toContain("currentPet = payload;");
    expect(windowSource).toContain("enforcePetWindowSize(currentPet);");
  });

  it("wires non-passive wheel scaling and automatic transparent pass-through without rebuilding Live2D", async () => {
    const [petWindowSource, scaleHookSource, hitHookSource, panelSource, ipcSource, preloadSource] =
      await Promise.all([
        readFile(new URL("../pet-window/PetWindow.tsx", import.meta.url), "utf8"),
        readFile(new URL("../pet-window/useWindowScale.ts", import.meta.url), "utf8"),
        readFile(new URL("../pet-window/useWindowInteractiveRegion.ts", import.meta.url), "utf8"),
        readFile(new URL("../components/PetEditor/QuickActionsPanel.tsx", import.meta.url), "utf8"),
        readFile(new URL("../../main/ipc.ts", import.meta.url), "utf8"),
        readFile(new URL("../../preload/pet.ts", import.meta.url), "utf8")
      ]);

    expect(petWindowSource).toContain("useWindowScale({");
    expect(petWindowSource).toContain("petScaleIndicator");
    expect(scaleHookSource).toContain('addEventListener("wheel", handleWheel, { passive: false })');
    expect(scaleHookSource).toContain("isPointOnModelRef.current(");
    expect(scaleHookSource).toContain("window.requestAnimationFrame");
    expect(scaleHookSource).toContain("inFlightRef.current = true");
    expect(scaleHookSource).toContain("setDesktopScale(nextScale)");
    expect(hitHookSource).toContain("setPointerInteractive(interactive)");
    expect(panelSource).toContain('addEventListener("wheel", handleWheel, { passive: false })');
    expect(panelSource).toContain("petConfig.onChanged");
    expect(ipcSource).toContain('handle("pet-window:set-desktop-scale", "pet"');
    expect(ipcSource).toContain('on("pet-window:set-pointer-interactive", "pet"');
    expect(preloadSource).toContain('ipcRenderer.invoke("pet-window:set-desktop-scale", scale)');
    expect(preloadSource).toContain('ipcRenderer.send("pet-window:set-pointer-interactive", value)');
  });
});
