import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WebContents } from "electron";

interface PendingLoad {
  resolve(): void;
  reject(error: Error): void;
}

const electronMock = vi.hoisted(() => ({
  workArea: { x: 0, y: 0, width: 1920, height: 1080 },
  matchingWorkArea: null as { x: number; y: number; width: number; height: number } | null,
  matchingScaleFactor: 1,
  displayMatchingCalls: [] as Array<{ x: number; y: number; width: number; height: number }>,
  screenListeners: new Map<string, Set<() => void>>(),
  cursorPoint: { x: 100, y: 100 },
  savedDesktopPositions: [] as Array<{ petId: string; position: { x: number; y: number } }>,
  savedDesktopGeometries: [] as Array<{
    petId: string;
    geometry: { desktopScale: number; desktopPosition?: { x: number; y: number } };
  }>,
  saveGeometryGate: null as null | (() => Promise<void>),
  instances: [] as Array<{
    destroyed: boolean;
    visible: boolean;
    loads: PendingLoad[];
    sent: Array<{ channel: string; payload?: unknown }>;
    destroyCalls: number;
    bounds: { x: number; y: number; width: number; height: number };
    setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>;
    ignoreMouseEventsCalls: Array<{ ignore: boolean; forward?: boolean }>;
    constructorOptions: Record<string, unknown>;
  }>
}));

vi.mock("./services/config/petConfigStore", () => ({
  saveLocalPetDesktopPosition: vi.fn(
    async (petId: string, position: { x: number; y: number }) => {
      electronMock.savedDesktopPositions.push({ petId, position: { ...position } });
      return undefined;
    }
  ),
  saveLocalPetDesktopGeometry: vi.fn(
    async (
      petId: string,
      geometry: { desktopScale: number; desktopPosition?: { x: number; y: number } }
    ) => {
      const gate = electronMock.saveGeometryGate;
      if (gate) {
        await gate();
      }
      electronMock.savedDesktopGeometries.push({
        petId,
        geometry: {
          desktopScale: geometry.desktopScale,
          ...(geometry.desktopPosition
            ? { desktopPosition: { ...geometry.desktopPosition } }
            : {})
        }
      });
      return {
        ...payload(petId, geometry.desktopScale, geometry.desktopPosition).definition
      };
    }
  )
}));

vi.mock("electron", () => {
  class FakeBrowserWindow {
    destroyed = false;
    visible = false;
    loads: PendingLoad[] = [];
    sent: Array<{ channel: string; payload?: unknown }> = [];
    destroyCalls = 0;
    bounds: { x: number; y: number; width: number; height: number };
    setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }> = [];
    ignoreMouseEventsCalls: Array<{ ignore: boolean; forward?: boolean }> = [];
    constructorOptions: Record<string, unknown>;
    private readonly listeners = new Map<string, Set<() => void>>();
    readonly webContents = {
      send: (channel: string, payload?: unknown): void => {
        this.sent.push({ channel, payload });
      },
      setWindowOpenHandler: vi.fn(),
      on: vi.fn()
    };

    constructor(options: unknown) {
      const bounds = options as { x: number; y: number; width: number; height: number };
      this.constructorOptions = options as Record<string, unknown>;
      this.bounds = {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height
      };
      electronMock.instances.push(this);
    }

    on(event: string, listener: () => void): void {
      const listeners = this.listeners.get(event) ?? new Set<() => void>();
      listeners.add(listener);
      this.listeners.set(event, listeners);
    }

    loadURL(_url: string): Promise<void> {
      return new Promise<void>((resolve, reject) => {
        this.loads.push({ resolve, reject });
      });
    }

    destroy(): void {
      if (this.destroyed) {
        return;
      }

      this.destroyCalls += 1;
      this.destroyed = true;
      this.visible = false;
      this.emit("closed");
    }

    isDestroyed(): boolean {
      return this.destroyed;
    }

    isVisible(): boolean {
      return this.visible;
    }

    show(): void {
      this.visible = true;
      this.emit("show");
    }

    focus(): void {}
    setResizable(): void {}
    setAlwaysOnTop(): void {}
    setVisibleOnAllWorkspaces(): void {}
    setIgnoreMouseEvents(ignore: boolean, options?: { forward?: boolean }): void {
      this.ignoreMouseEventsCalls.push({ ignore, forward: options?.forward });
    }
    getPosition(): [number, number] {
      return [this.bounds.x, this.bounds.y];
    }
    getBounds(): { x: number; y: number; width: number; height: number } {
      return { ...this.bounds };
    }
    setBounds(bounds: { x: number; y: number; width: number; height: number }): void {
      this.bounds = { ...bounds };
      this.setBoundsCalls.push({ ...bounds });
    }

    private emit(event: string): void {
      for (const listener of this.listeners.get(event) ?? []) {
        listener();
      }
    }
  }

  FakeBrowserWindow.getAllWindows = (): FakeBrowserWindow[] => electronMock.instances;

  return {
    BrowserWindow: FakeBrowserWindow,
    screen: {
      getPrimaryDisplay: () => ({
        workArea: { ...electronMock.workArea },
        scaleFactor: 1
      }),
      getDisplayMatching: (bounds: { x: number; y: number; width: number; height: number }) => {
        electronMock.displayMatchingCalls.push({ ...bounds });
        return {
          workArea: { ...(electronMock.matchingWorkArea ?? electronMock.workArea) },
          scaleFactor: electronMock.matchingScaleFactor
        };
      },
      getCursorScreenPoint: () => ({ ...electronMock.cursorPoint }),
      on: (event: string, listener: () => void) => {
        const listeners = electronMock.screenListeners.get(event) ?? new Set<() => void>();
        listeners.add(listener);
        electronMock.screenListeners.set(event, listeners);
      }
    }
  };
});

function payload(
  id: string,
  desktopScale = 1,
  desktopPosition?: { x: number; y: number }
) {
  return {
    id,
    name: id,
    modelPath: `pet-resource://local/${id}/live2d/model.model3.json`,
    definition: {
      id,
      name: id,
      description: "",
      modelPath: `pet-resource://local/${id}/live2d/model.model3.json`,
      personaPrompt: "",
      capabilities: {
        chat: true,
        voiceInput: false,
        voiceOutput: false,
        subtitles: true
      },
      details: { role: "", personality: "", scenes: [], features: [] },
      uiSettings: { theme: "soft" as const, desktopScale, desktopPosition }
    }
  };
}

async function resolveNextLoad(instanceIndex = 0): Promise<void> {
  await vi.waitFor(() => {
    expect(electronMock.instances[instanceIndex]?.loads.length).toBeGreaterThan(0);
  });
  electronMock.instances[instanceIndex]?.loads.shift()?.resolve();
}

beforeEach(() => {
  electronMock.instances = [];
  electronMock.workArea = { x: 0, y: 0, width: 1920, height: 1080 };
  electronMock.matchingWorkArea = null;
  electronMock.matchingScaleFactor = 1;
  electronMock.displayMatchingCalls = [];
  electronMock.screenListeners = new Map();
  electronMock.cursorPoint = { x: 100, y: 100 };
  electronMock.savedDesktopPositions = [];
  electronMock.savedDesktopGeometries = [];
  electronMock.saveGeometryGate = null;
  vi.resetModules();
  vi.useFakeTimers();
});

describe("pet window fixed transparent stage and operation generations", () => {
  it("creates a fixed non-resizable max-stage window regardless of saved desktop scale", async () => {
    const { closePetWindow, showPetWindow } = await import("./petWindow");
    const shown = showPetWindow(payload("pet-medium", 1));
    await resolveNextLoad();
    await shown;

    expect(electronMock.instances[0]?.bounds).toEqual({
      x: 1322,
      y: 332,
      width: 570,
      height: 720
    });
    expect(electronMock.instances[0]?.constructorOptions.resizable).toBe(false);
    expect(
      (electronMock.instances[0]?.constructorOptions.webPreferences as { backgroundThrottling?: boolean })
        .backgroundThrottling
    ).toBe(false);
    await closePetWindow({ playEffect: false });
  });

  it("keeps the outer stage bounds fixed across live enlarge, shrink, and restore updates without reopening", async () => {
    const { closePetWindow, getCurrentPetWindowPayload, showPetWindow, updateCurrentPetWindowPayload } =
      await import("./petWindow");
    const shown = showPetWindow(payload("pet-scale-cycle", 1));
    await resolveNextLoad();
    await shown;
    const instance = electronMock.instances[0];
    const initialBounds = { ...instance?.bounds };
    const setBoundsBefore = instance?.setBoundsCalls.length ?? 0;

    updateCurrentPetWindowPayload(payload("pet-scale-cycle", 1.5));
    expect(instance?.bounds).toEqual(initialBounds);
    expect(getCurrentPetWindowPayload()?.definition?.uiSettings?.desktopScale).toBe(1.5);

    updateCurrentPetWindowPayload(payload("pet-scale-cycle", 0.7));
    expect(instance?.bounds).toEqual(initialBounds);
    expect(getCurrentPetWindowPayload()?.definition?.uiSettings?.desktopScale).toBe(0.7);

    updateCurrentPetWindowPayload(payload("pet-scale-cycle", 1));
    expect(instance?.bounds).toEqual(initialBounds);
    expect(instance?.setBoundsCalls).toHaveLength(setBoundsBefore);
    expect(instance?.loads).toHaveLength(0);

    await closePetWindow({ playEffect: false });
  });

  it.each([
    { edge: "left", rawX: -3000, rawY: 0 },
    { edge: "right", rawX: 500, rawY: 0 },
    { edge: "top", rawX: -1200, rawY: -1500 },
    { edge: "bottom", rawX: -1200, rawY: 1500 }
  ])("keeps at least 80 DIP of the active scaled model visible at the $edge edge of an offset display", async ({ rawX, rawY }) => {
    const { calculateScaledPetWindowBounds, getActivePetRectOffset } = await import("./petWindow");
    const workArea = { x: -1920, y: -200, width: 1920, height: 1080 };
    const scale = 0.7;
    const clamped = calculateScaledPetWindowBounds(
      { x: rawX, y: rawY, width: 570, height: 720 },
      workArea,
      scale
    );
    const offset = getActivePetRectOffset(clamped, scale);
    const activeLeft = clamped.x + offset.x;
    const activeRight = activeLeft + offset.width;
    const activeTop = clamped.y + offset.y;
    const activeBottom = activeTop + offset.height;

    const visibleWidth = Math.min(activeRight, workArea.x + workArea.width) - Math.max(activeLeft, workArea.x);
    const visibleHeight = Math.min(activeBottom, workArea.y + workArea.height) - Math.max(activeTop, workArea.y);

    expect(clamped.width).toBe(570);
    expect(clamped.height).toBe(720);
    expect(visibleWidth).toBeGreaterThanOrEqual(80);
    expect(visibleHeight).toBeGreaterThanOrEqual(80);
  });

  it("matches displays using the active visible model rect across a different display scale factor", async () => {
    const { closePetWindow, getActivePetRectOffset, showPetWindow, updateCurrentPetWindowPayload } =
      await import("./petWindow");
    const shown = showPetWindow(payload("pet-secondary-display", 1));
    await resolveNextLoad();
    await shown;
    const instance = electronMock.instances[0];

    if (!instance) {
      throw new Error("Expected a pet window instance.");
    }

    instance.bounds = { x: -1000, y: 0, width: 570, height: 720 };
    electronMock.matchingWorkArea = { x: -1280, y: 0, width: 1280, height: 720 };
    electronMock.matchingScaleFactor = 1.5;
    updateCurrentPetWindowPayload(payload("pet-secondary-display", 1.5));

    const offset = getActivePetRectOffset({ width: 570, height: 720 }, 1.5);
    expect(instance.bounds).toEqual({ x: -1000, y: 0, width: 570, height: 720 });
    expect(electronMock.displayMatchingCalls.at(-1)).toEqual({
      x: -1000 + offset.x,
      y: offset.y,
      width: offset.width,
      height: offset.height
    });

    await closePetWindow({ playEffect: false });
  });

  it("preserves aspect ratio when the max stage exceeds a small display work area", async () => {
    const workArea = { x: 20, y: 30, width: 600, height: 700 };
    const { calculateScaledPetWindowBounds, getPetStageWindowSize } = await import("./petWindow");

    expect(getPetStageWindowSize(workArea)).toEqual({ width: 554, height: 700 });
    expect(
      calculateScaledPetWindowBounds(
        { x: 120, y: 130, width: 570, height: 720 },
        workArea,
        1.5
      )
    ).toMatchObject({
      width: 554,
      height: 700
    });
  });

  it("drags smoothly and allows a 70% pet to reach both horizontal and bottom screen edges without air barriers", async () => {
    const {
      closePetWindow,
      endPetWindowDrag,
      getActivePetRectOffset,
      movePetWindowDrag,
      showPetWindow,
      startPetWindowDrag
    } = await import("./petWindow");
    const shown = showPetWindow(payload("pet-drag", 0.7));
    await resolveNextLoad();
    await shown;
    const instance = electronMock.instances[0];
    const offset = getActivePetRectOffset({ width: 570, height: 720 }, 0.7);

    // Drag to far right edge -> exactly 80 DIP of active model visible
    startPetWindowDrag({ x: 100, y: 100 });
    electronMock.cursorPoint = { x: 2500, y: 100 };
    movePetWindowDrag({ x: 2500, y: 100 });
    await endPetWindowDrag();
    expect((instance?.bounds.x ?? 0) + offset.x).toBe(1920 - 80);

    // Drag to far left edge -> exactly 80 DIP of active model visible
    startPetWindowDrag({ x: 2500, y: 100 });
    electronMock.cursorPoint = { x: -2500, y: 100 };
    movePetWindowDrag({ x: -2500, y: 100 });
    await endPetWindowDrag();
    expect((instance?.bounds.x ?? 0) + offset.x + offset.width).toBe(80);

    // Drag to far bottom edge -> exactly 80 DIP of active model visible
    startPetWindowDrag({ x: 100, y: 100 });
    electronMock.cursorPoint = { x: 100, y: 2000 };
    movePetWindowDrag({ x: 100, y: 2000 });
    await endPetWindowDrag();
    expect((instance?.bounds.y ?? 0) + offset.y).toBe(1080 - 80);

    await closePetWindow({ playEffect: false });
  });

  it("recovers a saved partially off-screen position after display removal", async () => {
    const { closePetWindow, getActivePetRectOffset, showPetWindow } = await import("./petWindow");
    const shown = showPetWindow(payload("pet-saved-position", 1, { x: 1300, y: 600 }));
    await resolveNextLoad();
    await shown;
    const instance = electronMock.instances[0];

    expect(instance?.bounds).toEqual({ x: 1300, y: 600, width: 570, height: 720 });

    electronMock.workArea = { x: 0, y: 0, width: 1280, height: 720 };
    electronMock.matchingWorkArea = electronMock.workArea;
    for (const listener of electronMock.screenListeners.get("display-removed") ?? []) {
      listener();
    }

    const offset = getActivePetRectOffset({ width: 570, height: 720 }, 1);
    expect((instance?.bounds.x ?? 0) + offset.x).toBe(1280 - 80);
    expect((instance?.bounds.y ?? 0) + offset.y).toBe(720 - 80);
    await closePetWindow({ playEffect: false });
  });

  it("toggles automatic transparent-area pass-through, locks during drag, and respects manual click-through", async () => {
    const {
      closePetWindow,
      endPetWindowDrag,
      getPetWindowState,
      movePetWindowDrag,
      setPetWindowClickThrough,
      setPetWindowClickThroughControlInteractive,
      setPetWindowPointerInteractive,
      showPetWindow,
      startPetWindowDrag
    } = await import("./petWindow");
    const shown = showPetWindow(payload("pet-hit-through", 1));
    await resolveNextLoad();
    await shown;
    const instance = electronMock.instances[0];
    const sender = instance?.webContents as unknown as WebContents;

    // Unknown sender is ignored
    const callsBeforeUnknown = instance?.ignoreMouseEventsCalls.length ?? 0;
    setPetWindowPointerInteractive({} as WebContents, false);
    expect(instance?.ignoreMouseEventsCalls).toHaveLength(callsBeforeUnknown);

    // Moving to empty transparent area passes through; duplicate false is deduplicated
    setPetWindowPointerInteractive(sender, false);
    expect(instance?.ignoreMouseEventsCalls.at(-1)).toEqual({ ignore: true, forward: true });
    const countAfterFalse = instance?.ignoreMouseEventsCalls.length ?? 0;
    setPetWindowPointerInteractive(sender, false);
    expect(instance?.ignoreMouseEventsCalls).toHaveLength(countAfterFalse);

    // Hovering model restores interaction
    setPetWindowPointerInteractive(sender, true);
    expect(instance?.ignoreMouseEventsCalls.at(-1)).toEqual({ ignore: false, forward: true });

    // Active drag stays interactive even if pointer briefly leaves model rect
    startPetWindowDrag({ x: 100, y: 100 });
    setPetWindowPointerInteractive(sender, false);
    expect(instance?.ignoreMouseEventsCalls.at(-1)).toEqual({ ignore: false, forward: true });
    electronMock.cursorPoint = { x: 140, y: 120 };
    movePetWindowDrag({ x: 140, y: 120 });
    await endPetWindowDrag();
    expect(instance?.ignoreMouseEventsCalls.at(-1)).toEqual({ ignore: true, forward: true });

    // Manual click-through takes precedence over automatic pointer hit state
    setPetWindowClickThrough(true);
    setPetWindowPointerInteractive(sender, true);
    expect(instance?.ignoreMouseEventsCalls.at(-1)).toEqual({ ignore: true, forward: true });
    expect(getPetWindowState()).toMatchObject({
      visible: true,
      clickThrough: true,
      petId: "pet-hit-through"
    });

    // Hovering unlock button still enables interaction during manual click-through
    setPetWindowClickThroughControlInteractive(true);
    expect(instance?.ignoreMouseEventsCalls.at(-1)).toEqual({ ignore: false, forward: true });

    // Dragging stays blocked while manual click-through is active
    const boundsBeforeDrag = { ...instance?.bounds };
    startPetWindowDrag({ x: 100, y: 100 });
    electronMock.cursorPoint = { x: 500, y: 500 };
    movePetWindowDrag({ x: 500, y: 500 });
    expect(instance?.bounds).toEqual(boundsBeforeDrag);

    await closePetWindow({ playEffect: false });
  });

  it("performs live wheel scaling with ZERO setBounds calls on normal positions and debounces persistence", async () => {
    const { closePetWindow, getCurrentPetWindowPayload, setPetWindowDesktopScale, showPetWindow } =
      await import("./petWindow");
    const shown = showPetWindow(payload("pet-wheel", 1));
    await resolveNextLoad();
    await shown;
    const instance = electronMock.instances[0];
    const sender = instance?.webContents as unknown as WebContents;
    const initialBounds = { ...instance?.bounds };
    const setBoundsBefore = instance?.setBoundsCalls.length ?? 0;
    const onPersisted = vi.fn();

    expect(setPetWindowDesktopScale(sender, 1.02, onPersisted)).toEqual({ ok: true, desktopScale: 1.02 });
    expect(setPetWindowDesktopScale(sender, 1.04, onPersisted)).toEqual({ ok: true, desktopScale: 1.04 });
    expect(setPetWindowDesktopScale(sender, 1.36, onPersisted)).toEqual({ ok: true, desktopScale: 1.36 });
    expect(setPetWindowDesktopScale(sender, 0.72, onPersisted)).toEqual({ ok: true, desktopScale: 0.72 });
    expect(setPetWindowDesktopScale(sender, 1.18, onPersisted)).toEqual({ ok: true, desktopScale: 1.18 });
    expect(instance?.bounds).toEqual(initialBounds);
    expect(instance?.setBoundsCalls).toHaveLength(setBoundsBefore);
    expect(getCurrentPetWindowPayload()?.definition?.uiSettings?.desktopScale).toBe(1.18);
    expect(electronMock.savedDesktopGeometries).toHaveLength(0);
    expect(onPersisted).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(250);
    await vi.waitFor(() => {
      expect(electronMock.savedDesktopGeometries).toHaveLength(1);
    });
    expect(instance?.setBoundsCalls).toHaveLength(setBoundsBefore);
    expect(electronMock.savedDesktopGeometries[0]).toEqual({
      petId: "pet-wheel",
      geometry: { desktopScale: 1.18 }
    });
    expect(onPersisted).toHaveBeenCalledTimes(1);

    await closePetWindow({ playEffect: false });
  });

  it("nudges a deeply submerged pet back to 80 DIP visible only when shrinking settles", async () => {
    const {
      closePetWindow,
      endPetWindowDrag,
      getActivePetRectOffset,
      movePetWindowDrag,
      setPetWindowDesktopScale,
      showPetWindow,
      startPetWindowDrag
    } = await import("./petWindow");
    const shown = showPetWindow(payload("pet-submerged-shrink", 1.5));
    await resolveNextLoad();
    await shown;
    const instance = electronMock.instances[0];
    const sender = instance?.webContents as unknown as WebContents;

    // Submerge the 150% pet so only 80 DIP of its head stays above bottom edge
    startPetWindowDrag({ x: 100, y: 100 });
    electronMock.cursorPoint = { x: 100, y: 2000 };
    movePetWindowDrag({ x: 100, y: 2000 });
    await endPetWindowDrag();
    const setBoundsAfterDrag = instance?.setBoundsCalls.length ?? 0;

    // Shrinking does NOT call setBounds during active wheel ticks
    setPetWindowDesktopScale(sender, 0.7);
    expect(instance?.setBoundsCalls).toHaveLength(setBoundsAfterDrag);

    // Once debounce settles, recovers so 80 DIP of the 70% model stays visible and persists position
    await vi.advanceTimersByTimeAsync(250);
    await vi.waitFor(() => {
      expect(electronMock.savedDesktopGeometries).toHaveLength(1);
    });
    const offsetSmall = getActivePetRectOffset({ width: 570, height: 720 }, 0.7);
    expect((instance?.bounds.y ?? 0) + offsetSmall.y).toBe(1080 - 80);
    expect(electronMock.savedDesktopGeometries[0]).toEqual({
      petId: "pet-submerged-shrink",
      geometry: {
        desktopScale: 0.7,
        desktopPosition: { x: instance?.bounds.x, y: instance?.bounds.y }
      }
    });

    await closePetWindow({ playEffect: false });
  });

  it("flushes pending wheel scale persistence before closing, switching pets, dragging, or shutting down", async () => {
    const {
      closePetWindow,
      endPetWindowDrag,
      flushPendingPetWindowDesktopScalePersistence,
      movePetWindowDrag,
      setPetWindowDesktopScale,
      showPetWindow,
      startPetWindowDrag
    } = await import("./petWindow");

    // 1. Flush before close
    const firstShow = showPetWindow(payload("pet-close-flush"));
    await resolveNextLoad();
    await firstShow;
    const sender1 = electronMock.instances[0]?.webContents as unknown as WebContents;
    setPetWindowDesktopScale(sender1, 1.24);
    expect(electronMock.savedDesktopGeometries).toHaveLength(0);
    await closePetWindow({ playEffect: false });
    expect(electronMock.savedDesktopGeometries).toHaveLength(1);
    expect(electronMock.savedDesktopGeometries[0]).toMatchObject({
      petId: "pet-close-flush",
      geometry: { desktopScale: 1.24 }
    });

    // 2. Flush before drag without overwriting post-drag position
    const secondShow = showPetWindow(payload("pet-drag-flush"));
    await resolveNextLoad(1);
    await secondShow;
    const sender2 = electronMock.instances[1]?.webContents as unknown as WebContents;
    setPetWindowDesktopScale(sender2, 0.82);
    startPetWindowDrag({ x: 100, y: 100 });
    await vi.waitFor(() => {
      expect(electronMock.savedDesktopGeometries).toHaveLength(2);
    });
    expect(electronMock.savedDesktopGeometries[1]).toEqual({
      petId: "pet-drag-flush",
      geometry: { desktopScale: 0.82 }
    });
    electronMock.cursorPoint = { x: 160, y: 140 };
    movePetWindowDrag({ x: 160, y: 140 });
    await endPetWindowDrag();
    expect(electronMock.savedDesktopPositions.at(-1)?.petId).toBe("pet-drag-flush");

    // 3. Explicit shutdown flush
    setPetWindowDesktopScale(sender2, 1.14);
    await flushPendingPetWindowDesktopScalePersistence();
    expect(electronMock.savedDesktopGeometries.at(-1)).toMatchObject({
      petId: "pet-drag-flush",
      geometry: { desktopScale: 1.14 }
    });

    // 4. Flush before switching to another pet
    setPetWindowDesktopScale(sender2, 1.42);
    const switchShow = showPetWindow(payload("pet-other"));
    await resolveNextLoad(1);
    await switchShow;
    await vi.waitFor(() => {
      expect(electronMock.savedDesktopGeometries.at(-1)).toMatchObject({
        petId: "pet-drag-flush",
        geometry: { desktopScale: 1.42 }
      });
    });

    await closePetWindow({ playEffect: false });
  });

  it("blocks wheel scaling during click-through, dragging, or unbound/pending loads and cancels stale writes", async () => {
    const {
      clearCurrentPetWindowPayload,
      closePetWindow,
      endPetWindowDrag,
      getCurrentPetWindowPayload,
      setPetWindowClickThrough,
      setPetWindowDesktopScale,
      showPetWindow,
      startPetWindowDrag,
      updateCurrentPetWindowPayload
    } = await import("./petWindow");

    const shown = showPetWindow(payload("pet-guarded"));
    await resolveNextLoad();
    await shown;
    const instance = electronMock.instances[0];
    const sender = instance?.webContents as unknown as WebContents;

    // Unknown sender rejected
    expect(setPetWindowDesktopScale({} as WebContents, 1.2)).toEqual({ ok: false, desktopScale: 1 });

    // Click-through rejected
    setPetWindowClickThrough(true);
    expect(setPetWindowDesktopScale(sender, 1.2)).toEqual({ ok: false, desktopScale: 1 });
    setPetWindowClickThrough(false);

    // Active drag rejected
    startPetWindowDrag({ x: 100, y: 100 });
    expect(setPetWindowDesktopScale(sender, 1.2)).toEqual({ ok: false, desktopScale: 1 });
    await endPetWindowDrag();

    // External editor update cancels pending wheel debounce
    const canceledOnPersisted = vi.fn();
    expect(setPetWindowDesktopScale(sender, 1.3, canceledOnPersisted)).toEqual({
      ok: true,
      desktopScale: 1.3
    });
    updateCurrentPetWindowPayload(payload("pet-guarded", 0.85));
    await vi.advanceTimersByTimeAsync(300);
    expect(electronMock.savedDesktopGeometries).toHaveLength(0);
    expect(canceledOnPersisted).not.toHaveBeenCalled();
    expect(getCurrentPetWindowPayload()?.definition?.uiSettings?.desktopScale).toBe(0.85);

    // Stale in-flight persistence does not broadcast after a newer wheel tick
    let releaseFirstWrite: (() => void) | undefined;
    electronMock.saveGeometryGate = () =>
      new Promise<void>((resolve) => {
        releaseFirstWrite = resolve;
      });
    const staleOnPersisted = vi.fn();
    setPetWindowDesktopScale(sender, 1.12, staleOnPersisted);
    await vi.advanceTimersByTimeAsync(250);
    electronMock.saveGeometryGate = null;

    const latestOnPersisted = vi.fn();
    setPetWindowDesktopScale(sender, 1.22, latestOnPersisted);
    releaseFirstWrite?.();
    await vi.advanceTimersByTimeAsync(250);
    await vi.waitFor(() => {
      expect(latestOnPersisted).toHaveBeenCalledTimes(1);
    });
    expect(staleOnPersisted).not.toHaveBeenCalled();

    // Pending replacement load rejects wheel scaling from old page
    const replacementShow = showPetWindow(payload("pet-next"));
    await vi.waitFor(() => {
      expect(instance?.loads.length).toBeGreaterThan(0);
    });
    expect(setPetWindowDesktopScale(sender, 1.44)).toEqual({ ok: false, desktopScale: 1.22 });
    instance?.loads.shift()?.resolve();
    await replacementShow;

    // Deletion clears pending wheel debounce without writing
    setPetWindowDesktopScale(sender, 1.44);
    const writesBeforeDelete = electronMock.savedDesktopGeometries.length;
    clearCurrentPetWindowPayload("pet-next");
    await vi.advanceTimersByTimeAsync(300);
    expect(electronMock.savedDesktopGeometries).toHaveLength(writesBeforeDelete);

    await closePetWindow({ playEffect: false });
  });

  it("does not let a delayed close destroy a newer pet", async () => {
    const { closePetWindow, getPetWindowState, showPetWindow } = await import("./petWindow");
    const firstShow = showPetWindow(payload("pet-a"));
    await resolveNextLoad();
    await expect(firstShow).resolves.toMatchObject({ visible: true, petId: "pet-a" });

    const delayedClose = closePetWindow({ playEffect: true });
    const secondShow = showPetWindow(payload("pet-b"));
    await resolveNextLoad();
    await expect(secondShow).resolves.toMatchObject({ visible: true, petId: "pet-b" });

    await vi.advanceTimersByTimeAsync(3300);
    await expect(delayedClose).resolves.toMatchObject({ visible: true, petId: "pet-b" });
    expect(electronMock.instances[0]?.destroyCalls).toBe(0);
    expect(getPetWindowState()).toMatchObject({ visible: true, petId: "pet-b" });

    await closePetWindow({ playEffect: false });
  });

  it("keeps the last payload but resets a re-enabled pet to its default position", async () => {
    const { closePetWindow, showExistingPetWindow, showPetWindow } = await import("./petWindow");
    const firstShow = showPetWindow(payload("pet-a", 1.5, { x: 900, y: 200 }));
    await resolveNextLoad();
    await firstShow;
    expect(electronMock.instances[0]?.bounds).toEqual({
      x: 900,
      y: 200,
      width: 570,
      height: 720
    });
    await expect(closePetWindow({ playEffect: false })).resolves.toMatchObject({ visible: false });

    const restored = showExistingPetWindow();
    await resolveNextLoad(1);
    await expect(restored).resolves.toMatchObject({ visible: true, petId: "pet-a" });
    expect(electronMock.instances[1]?.bounds).toEqual({
      x: 1322,
      y: 332,
      width: 570,
      height: 720
    });
    expect(electronMock.savedDesktopPositions.at(-1)).toEqual({
      petId: "pet-a",
      position: { x: 1322, y: 332 }
    });

    await closePetWindow({ playEffect: false });
  });

  it("coalesces repeated close requests for the same generation", async () => {
    const { closePetWindow, showPetWindow } = await import("./petWindow");
    const shown = showPetWindow(payload("pet-a"));
    await resolveNextLoad();
    await shown;

    const firstClose = closePetWindow({ playEffect: true });
    const repeatedClose = closePetWindow({ playEffect: true });
    await vi.advanceTimersByTimeAsync(3300);
    await Promise.all([firstClose, repeatedClose]);

    expect(electronMock.instances[0]?.destroyCalls).toBe(1);
    expect(
      electronMock.instances[0]?.sent.filter((event) => event.channel === "pet-window:play-close-effect")
    ).toHaveLength(1);
  });

  it("exposes the incoming payload while a replacement page is loading and binds sensitive requests only after commit", async () => {
    const {
      closePetWindow,
      getBoundPetWindowPayload,
      getCurrentPetWindowPayload,
      showPetWindow
    } = await import("./petWindow");
    const firstShow = showPetWindow(payload("pet-a", 0.7));
    await vi.waitFor(() => {
      expect(electronMock.instances[0]?.loads.length).toBeGreaterThan(0);
    });
    const sender = electronMock.instances[0]?.webContents as unknown as WebContents;

    expect(getBoundPetWindowPayload(sender)).toBeUndefined();
    electronMock.instances[0]?.loads.shift()?.resolve();
    await firstShow;
    expect(getBoundPetWindowPayload(sender)?.id).toBe("pet-a");

    const replacementShow = showPetWindow(payload("pet-b", 1.5));
    await vi.waitFor(() => {
      expect(electronMock.instances[0]?.loads.length).toBeGreaterThan(0);
    });
    expect(getCurrentPetWindowPayload()?.id).toBe("pet-b");
    expect(getBoundPetWindowPayload(sender)).toBeUndefined();

    electronMock.instances[0]?.loads.shift()?.resolve();
    await expect(replacementShow).resolves.toMatchObject({ visible: true, petId: "pet-b" });
    expect(getBoundPetWindowPayload(sender)?.id).toBe("pet-b");
    expect(getBoundPetWindowPayload({} as WebContents)).toBeUndefined();

    await closePetWindow({ playEffect: false });
  });

  it("authorizes unloading cleanup only for the previously committed pet on the same reused window", async () => {
    const {
      closePetWindow,
      isUnloadingPetWindowSender,
      showPetWindow
    } = await import("./petWindow");

    const firstShow = showPetWindow(payload("pet-a"));
    await vi.waitFor(() => {
      expect(electronMock.instances[0]?.loads.length).toBeGreaterThan(0);
    });
    const firstSender = electronMock.instances[0]?.webContents as unknown as WebContents;

    // Initial window load has no previously committed pet.
    expect(isUnloadingPetWindowSender(firstSender, "pet-a")).toBe(false);
    electronMock.instances[0]?.loads.shift()?.resolve();
    await firstShow;

    // Idle committed window is not unloading.
    expect(isUnloadingPetWindowSender(firstSender, "pet-a")).toBe(false);

    // Direct pet switch reusing the same window allows cleanup only for pet-a.
    const switchShow = showPetWindow(payload("pet-b"));
    await vi.waitFor(() => {
      expect(electronMock.instances[0]?.loads.length).toBeGreaterThan(0);
    });
    expect(isUnloadingPetWindowSender(firstSender, "pet-a")).toBe(true);
    expect(isUnloadingPetWindowSender(firstSender, "pet-b")).toBe(false);
    expect(isUnloadingPetWindowSender(firstSender, "pet-c")).toBe(false);
    expect(isUnloadingPetWindowSender({} as WebContents, "pet-a")).toBe(false);

    electronMock.instances[0]?.loads.shift()?.resolve();
    await switchShow;
    expect(isUnloadingPetWindowSender(firstSender, "pet-a")).toBe(false);
    expect(isUnloadingPetWindowSender(firstSender, "pet-b")).toBe(false);

    // Reloading the same pet on the reused window still recognizes pet-b as unloading.
    const reloadShow = showPetWindow(payload("pet-b"));
    await vi.waitFor(() => {
      expect(electronMock.instances[0]?.loads.length).toBeGreaterThan(0);
    });
    expect(isUnloadingPetWindowSender(firstSender, "pet-b")).toBe(true);
    expect(isUnloadingPetWindowSender(firstSender, "pet-a")).toBe(false);
    electronMock.instances[0]?.loads.shift()?.resolve();
    await reloadShow;

    // After closing the window, a freshly created window must not inherit pet-b as unloading.
    await closePetWindow({ playEffect: false });
    const reopenedShow = showPetWindow(payload("pet-c"));
    await vi.waitFor(() => {
      expect(electronMock.instances[1]?.loads.length).toBeGreaterThan(0);
    });
    const secondSender = electronMock.instances[1]?.webContents as unknown as WebContents;
    expect(isUnloadingPetWindowSender(secondSender, "pet-b")).toBe(false);
    expect(isUnloadingPetWindowSender(secondSender, "pet-c")).toBe(false);
    expect(isUnloadingPetWindowSender(firstSender, "pet-b")).toBe(false);

    electronMock.instances[1]?.loads.shift()?.resolve();
    await reopenedShow;
    await closePetWindow({ playEffect: false });
  });

  it("keeps the last successful payload when a replacement page fails to load", async () => {
    const { closePetWindow, getCurrentPetWindowPayload, showPetWindow } = await import("./petWindow");
    const firstShow = showPetWindow(payload("pet-a"));
    await resolveNextLoad();
    await firstShow;

    const replacementShow = showPetWindow(payload("pet-b", 1.5));
    await vi.waitFor(() => {
      expect(electronMock.instances[0]?.loads.length).toBeGreaterThan(0);
    });
    electronMock.instances[0]?.loads.shift()?.reject(new Error("load failed"));

    await expect(replacementShow).rejects.toThrow("load failed");
    expect(getCurrentPetWindowPayload()?.id).toBe("pet-a");
    expect(electronMock.instances[0]?.bounds).toEqual({
      x: 1322,
      y: 332,
      width: 570,
      height: 720
    });
    await closePetWindow({ playEffect: false });
  });

  it("queues a preview while opening a pet and sends later previews to its desktop window", async () => {
    const {
      closePetWindow,
      consumePendingPetWindowSourcePreview,
      previewPetWindowSource
    } = await import("./petWindow");
    const source = {
      sourceKind: "motion" as const,
      sourceFileName: "angry01.mtn",
      runtimeName: "Tap"
    };

    const openingPreview = previewPetWindowSource(payload("pet-a"), source);
    await resolveNextLoad();
    await expect(openingPreview).resolves.toMatchObject({ ok: true, state: { visible: true } });
    expect(consumePendingPetWindowSourcePreview()).toMatchObject({ source });
    expect(consumePendingPetWindowSourcePreview()).toBeUndefined();

    await expect(previewPetWindowSource(payload("pet-a"), source)).resolves.toMatchObject({ ok: true });
    expect(
      electronMock.instances[0]?.sent.find((event) => event.channel === "pet-window:preview-source")
    ).toMatchObject({ payload: { source } });

    await closePetWindow({ playEffect: false });
  });
});
