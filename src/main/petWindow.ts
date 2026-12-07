import { BrowserWindow, screen } from "electron";
import path from "node:path";
import type { PetDefinition, PetDesktopPosition, PetLineEvent } from "../shared/types/pet";
import type {
  DesktopPetPayload,
  PetWindowDragPoint,
  PetWindowScaleResult,
  PetWindowSourcePreviewEvent,
  PetWindowSourcePreviewResult,
  PetWindowState
} from "../shared/types/window";
import type { PetExpressionSourceItem } from "../shared/types/pet";
import type { WebContents } from "electron";
import { hardenWindowNavigation } from "./windowSecurity";
import {
  maxPetDesktopScale,
  normalizePetDesktopPosition,
  normalizePetDesktopScale
} from "../shared/validation/petUiSettings";
import {
  saveLocalPetDesktopGeometry,
  saveLocalPetDesktopPosition
} from "./services/config/petConfigStore";

let petWindow: BrowserWindow | null = null;
let currentPet: DesktopPetPayload | null = null;
let committedPetWindow: { window: BrowserWindow; petId: string } | null = null;
let petWindowOperationGeneration = 0;
let pendingPetWindowLoad:
  | {
      generation: number;
      window: BrowserWindow;
      payload: DesktopPetPayload;
    }
  | undefined;
let closeOperation:
  | {
      generation: number;
      promise: Promise<PetWindowState>;
    }
  | undefined;
let clickThrough = false;
let clickThroughControlInteractive = false;
let pointerOverInteractiveRegion = true;
let lastAppliedIgnoreMouseEvents: boolean | undefined;
let cursorTrackingTimer: NodeJS.Timeout | undefined;
let dragStart:
  | {
      pointer: PetWindowDragPoint;
      window: { x: number; y: number; width: number; height: number };
    }
  | null = null;
let pendingSourcePreview: PetWindowSourcePreviewEvent | undefined;
let activeSourcePreview: PetWindowSourcePreviewEvent | undefined;
let sourcePreviewSequence = 0;
let displayListenersRegistered = false;
let resetPositionOnNextCreate = false;
let pendingDefaultPositionWindow: BrowserWindow | undefined;
let desktopScaleWriteSequence = 0;
let pendingDesktopScalePersistence:
  | {
      petId: string;
      sequence: number;
      desktopScale: number;
      desktopPosition?: PetDesktopPosition;
      onPersisted?: (pet: PetDefinition) => void;
      timer?: NodeJS.Timeout;
    }
  | undefined;
let inFlightDesktopScalePersistence: Promise<void> | undefined;
const stateListeners = new Set<(state: PetWindowState) => void>();
const petWindowWidth = 380;
const petWindowHeight = 480;
const petWindowEdgeMargin = 28;
const petWindowMinimumVisibleWidth = 80;
const petWindowMinimumVisibleHeight = 80;
const closeEffectDurationMs = 3300;
const cursorTrackingIntervalMs = 50;
const desktopScalePersistDebounceMs = 250;
type ClosePetWindowOptions = {
  playEffect?: boolean;
};

interface WindowRectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}

function getDesktopScale(payload: DesktopPetPayload | null | undefined): number {
  return normalizePetDesktopScale(payload?.definition?.uiSettings?.desktopScale);
}

const petWindowPadding = 10;
const petStageHostWidthRatio = 0.82;
const petStageHostHeightRatio = 0.88;

export function getPetStageWindowSize(
  workArea: WindowRectangle
): Pick<WindowRectangle, "width" | "height"> {
  const effectiveStageScale = Math.min(
    maxPetDesktopScale,
    workArea.width / petWindowWidth,
    workArea.height / petWindowHeight
  );

  return {
    width: Math.max(1, Math.round(petWindowWidth * effectiveStageScale)),
    height: Math.max(1, Math.round(petWindowHeight * effectiveStageScale))
  };
}

export function getActivePetRectOffset(
  stageSize: Pick<WindowRectangle, "width" | "height">,
  desktopScale: number
): WindowRectangle {
  const effectiveStageScale = Math.min(
    maxPetDesktopScale,
    stageSize.width / petWindowWidth,
    stageSize.height / petWindowHeight
  );
  const clampedScale = Math.min(normalizePetDesktopScale(desktopScale), effectiveStageScale);
  const ratio = effectiveStageScale > 0 ? clampedScale / effectiveStageScale : 1;
  const innerWidth = Math.max(1, stageSize.width - petWindowPadding * 2);
  const innerHeight = Math.max(1, stageSize.height - petWindowPadding * 2);
  const maxHostWidth = innerWidth * petStageHostWidthRatio;
  const maxHostHeight = innerHeight * petStageHostHeightRatio;
  const activeWidth = Math.max(1, Math.round(maxHostWidth * ratio));
  const activeHeight = Math.max(1, Math.round(maxHostHeight * ratio));
  const hostCenterX = petWindowPadding + maxHostWidth / 2;
  const hostBottomY = stageSize.height - petWindowPadding;

  return {
    x: Math.round(hostCenterX - activeWidth / 2),
    y: Math.round(hostBottomY - activeHeight),
    width: activeWidth,
    height: activeHeight
  };
}

function getActivePetScreenRect(bounds: WindowRectangle, desktopScale: number): WindowRectangle {
  const offset = getActivePetRectOffset(bounds, desktopScale);

  return {
    x: bounds.x + offset.x,
    y: bounds.y + offset.y,
    width: offset.width,
    height: offset.height
  };
}

function clampCoordinate(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
}

function clampPetWindowBoundsToWorkArea(
  bounds: WindowRectangle,
  workArea: WindowRectangle,
  desktopScale = maxPetDesktopScale
): WindowRectangle {
  const offset = getActivePetRectOffset(bounds, desktopScale);
  const minimumVisibleWidth = Math.min(offset.width, petWindowMinimumVisibleWidth);
  const minimumVisibleHeight = Math.min(offset.height, petWindowMinimumVisibleHeight);
  const clampedActiveX = clampCoordinate(
    bounds.x + offset.x,
    workArea.x - offset.width + minimumVisibleWidth,
    workArea.x + workArea.width - minimumVisibleWidth
  );
  const clampedActiveY = clampCoordinate(
    bounds.y + offset.y,
    workArea.y - offset.height + minimumVisibleHeight,
    workArea.y + workArea.height - minimumVisibleHeight
  );

  return {
    ...bounds,
    x: Math.round(clampedActiveX - offset.x),
    y: Math.round(clampedActiveY - offset.y)
  };
}

export function calculateScaledPetWindowBounds(
  currentBounds: WindowRectangle,
  workArea: WindowRectangle,
  desktopScale: number
): WindowRectangle {
  const normalizedScale = normalizePetDesktopScale(desktopScale);
  const size = getPetStageWindowSize(workArea);
  const currentOffset = getActivePetRectOffset(currentBounds, normalizedScale);
  const nextOffset = getActivePetRectOffset(size, normalizedScale);
  const anchorCenterX = currentBounds.x + currentOffset.x + currentOffset.width / 2;
  const anchorBottomY = currentBounds.y + currentOffset.y + currentOffset.height;
  const desiredX =
    currentBounds.width === size.width
      ? currentBounds.x
      : Math.round(anchorCenterX - nextOffset.width / 2 - nextOffset.x);
  const desiredY =
    currentBounds.height === size.height
      ? currentBounds.y
      : Math.round(anchorBottomY - nextOffset.height - nextOffset.y);

  return clampPetWindowBoundsToWorkArea(
    {
      x: desiredX,
      y: desiredY,
      width: size.width,
      height: size.height
    },
    workArea,
    normalizedScale
  );
}

function getInitialPetWindowBounds(
  payload: DesktopPetPayload,
  useDefaultPosition = false
): WindowRectangle {
  const desktopScale = getDesktopScale(payload);
  const savedPosition = useDefaultPosition
    ? undefined
    : normalizePetDesktopPosition(payload.definition?.uiSettings?.desktopPosition);
  const primaryWorkArea = screen.getPrimaryDisplay().workArea;
  const provisionalSize = getPetStageWindowSize(primaryWorkArea);
  const workArea = savedPosition
    ? screen.getDisplayMatching(
        getActivePetScreenRect(
          {
            x: savedPosition.x,
            y: savedPosition.y,
            width: provisionalSize.width,
            height: provisionalSize.height
          },
          desktopScale
        )
      ).workArea
    : primaryWorkArea;
  const size = getPetStageWindowSize(workArea);
  const desiredX = savedPosition?.x ?? Math.round(
    workArea.x + workArea.width - size.width - petWindowEdgeMargin
  );
  const desiredY = savedPosition?.y ?? Math.round(
    workArea.y + workArea.height - size.height - petWindowEdgeMargin
  );

  return clampPetWindowBoundsToWorkArea(
    {
      x: desiredX,
      y: desiredY,
      width: size.width,
      height: size.height
    },
    workArea,
    desktopScale
  );
}

function getCurrentDragPoint(fallback: PetWindowDragPoint): PetWindowDragPoint {
  const point = screen.getCursorScreenPoint();

  if (Number.isFinite(point.x) && Number.isFinite(point.y)) {
    return point;
  }

  return fallback;
}

function normalizeCloseLineText(line: unknown): { text?: string } | undefined {
  if (typeof line === "string") {
    return { text: line };
  }

  if (!line || typeof line !== "object") {
    return undefined;
  }

  const item = line as { text?: unknown };

  return {
    text: typeof item.text === "string" ? item.text : undefined
  };
}

function hasConfiguredPetEvent(pet: PetDefinition | undefined, eventName: PetLineEvent): boolean {
  const configuredSource = pet?.eventSettings?.[eventName]?.source;
  const hasSource = Boolean(configuredSource?.sourceFileName?.trim());
  const configuredExpression = pet?.eventSettings?.[eventName]?.expression;
  const hasExpression = Boolean(configuredExpression && pet?.expressions?.[configuredExpression]);
  const hasLine = Boolean(
    pet?.lines?.[eventName]?.some((line) => {
      const normalizedLine = normalizeCloseLineText(line);

      return Boolean(normalizedLine?.text?.trim());
    })
  );

  return hasSource || hasExpression || hasLine;
}

function getPetWindowUrl(payload: DesktopPetPayload): string {
  const searchParams = new URLSearchParams({
    petId: payload.id,
    petName: payload.name,
    modelPath: payload.modelPath,
    avatar: payload.avatar ?? payload.name.slice(0, 2).toUpperCase()
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;

  if (devServerUrl) {
    return `${devServerUrl}/pet.html?${searchParams.toString()}`;
  }

  const filePath = path.join(__dirname, "../renderer/pet.html").replace(/\\/g, "/");

  return `file:///${filePath}?${searchParams.toString()}`;
}

function applyPetWindowMouseIgnore(force = false): void {
  if (!petWindow || petWindow.isDestroyed()) {
    return;
  }

  const shouldIgnore = clickThrough
    ? !clickThroughControlInteractive
    : !pointerOverInteractiveRegion && !dragStart;

  if (!force && lastAppliedIgnoreMouseEvents === shouldIgnore) {
    return;
  }

  lastAppliedIgnoreMouseEvents = shouldIgnore;
  petWindow.setIgnoreMouseEvents(shouldIgnore, {
    forward: true
  });
}

function applyPetWindowState(): void {
  if (!petWindow) {
    return;
  }

  petWindow.setResizable(false);
  petWindow.setAlwaysOnTop(true, "screen-saver");
  petWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  applyPetWindowMouseIgnore(true);
}

function updateCurrentPetDesktopPosition(position: PetDesktopPosition): void {
  const definition = currentPet?.definition;

  if (!currentPet || !definition) {
    return;
  }

  currentPet = {
    ...currentPet,
    definition: {
      ...definition,
      uiSettings: {
        theme: definition.uiSettings?.theme ?? "soft",
        ...definition.uiSettings,
        desktopPosition: position
      }
    }
  };
}

async function persistCurrentPetWindowPosition(bounds: WindowRectangle): Promise<void> {
  const payload = currentPet;

  if (!payload) {
    return;
  }

  const desktopPosition = { x: bounds.x, y: bounds.y };
  updateCurrentPetDesktopPosition(desktopPosition);
  await saveLocalPetDesktopPosition(payload.id, desktopPosition);
}

function persistCurrentPetWindowPositionInBackground(bounds: WindowRectangle): void {
  void persistCurrentPetWindowPosition(bounds).catch(() => undefined);
}

function clearPendingDesktopScalePersistence(): void {
  if (pendingDesktopScalePersistence?.timer) {
    clearTimeout(pendingDesktopScalePersistence.timer);
  }
  pendingDesktopScalePersistence = undefined;
}

function recoverBoundsAfterScaleIfOffscreen(
  petId: string,
  sequence: number,
  desktopScale: number
): PetDesktopPosition | undefined {
  if (
    !petWindow ||
    petWindow.isDestroyed() ||
    dragStart ||
    currentPet?.id !== petId ||
    sequence !== desktopScaleWriteSequence
  ) {
    return undefined;
  }

  const bounds = petWindow.getBounds();
  const workArea = screen.getDisplayMatching(
    getActivePetScreenRect(bounds, desktopScale)
  ).workArea;
  const nextBounds = calculateScaledPetWindowBounds(bounds, workArea, desktopScale);

  if (
    bounds.x === nextBounds.x &&
    bounds.y === nextBounds.y &&
    bounds.width === nextBounds.width &&
    bounds.height === nextBounds.height
  ) {
    return undefined;
  }

  petWindow.setBounds(nextBounds, false);
  const desktopPosition = { x: nextBounds.x, y: nextBounds.y };
  updateCurrentPetDesktopPosition(desktopPosition);
  emitCursorMoved();
  return desktopPosition;
}

function commitDesktopScalePersistenceEntry(
  entry: {
    petId: string;
    sequence: number;
    desktopScale: number;
    desktopPosition?: PetDesktopPosition;
    includePosition?: boolean;
    onPersisted?: (pet: PetDefinition) => void;
  }
): Promise<void> {
  const recoveredPosition =
    entry.includePosition === false
      ? undefined
      : recoverBoundsAfterScaleIfOffscreen(entry.petId, entry.sequence, entry.desktopScale);
  const positionToPersist =
    entry.includePosition === false ? undefined : recoveredPosition ?? entry.desktopPosition;
  const persistPromise = (async () => {
    try {
      const savedPet = await saveLocalPetDesktopGeometry(entry.petId, {
        desktopScale: entry.desktopScale,
        ...(positionToPersist ? { desktopPosition: positionToPersist } : {})
      });
      if (savedPet && entry.sequence === desktopScaleWriteSequence) {
        entry.onPersisted?.(savedPet);
      }
    } catch {
      // Keep interactive desktop resizing resilient if disk persistence fails.
    }
  })();

  const trackedPromise = persistPromise.finally(() => {
    if (inFlightDesktopScalePersistence === trackedPromise) {
      inFlightDesktopScalePersistence = undefined;
    }
  });
  inFlightDesktopScalePersistence = trackedPromise;

  return trackedPromise;
}

export async function flushPendingPetWindowDesktopScalePersistence(options?: {
  includePosition?: boolean;
}): Promise<void> {
  const includePosition = options?.includePosition !== false;
  const previousInFlight = inFlightDesktopScalePersistence;
  const pending = pendingDesktopScalePersistence;

  if (pending) {
    if (pending.timer) {
      clearTimeout(pending.timer);
    }
    pendingDesktopScalePersistence = undefined;
    const entryToCommit = {
      petId: pending.petId,
      sequence: pending.sequence,
      desktopScale: pending.desktopScale,
      desktopPosition: pending.desktopPosition,
      includePosition,
      onPersisted: pending.onPersisted
    };
    const commitChain = (async () => {
      if (previousInFlight) {
        await previousInFlight;
      }
      await commitDesktopScalePersistenceEntry(entryToCommit);
    })();
    inFlightDesktopScalePersistence = commitChain;
    await commitChain;
    return;
  }

  if (previousInFlight) {
    await previousInFlight;
  }
}

function enforcePetWindowSize(payload: DesktopPetPayload | null | undefined = currentPet): void {
  if (!petWindow || petWindow.isDestroyed()) {
    return;
  }

  const desktopScale = getDesktopScale(payload);
  const bounds = petWindow.getBounds();
  const workArea = screen.getDisplayMatching(
    getActivePetScreenRect(bounds, desktopScale)
  ).workArea;
  const nextBounds = calculateScaledPetWindowBounds(
    bounds,
    workArea,
    desktopScale
  );

  if (
    bounds.x === nextBounds.x &&
    bounds.y === nextBounds.y &&
    bounds.width === nextBounds.width &&
    bounds.height === nextBounds.height
  ) {
    return;
  }

  petWindow.setBounds(nextBounds, false);
  persistCurrentPetWindowPositionInBackground(nextBounds);
}

function registerDisplayRecoveryListeners(): void {
  if (displayListenersRegistered) {
    return;
  }

  displayListenersRegistered = true;
  const recoverPetWindow = (): void => {
    enforcePetWindowSize(currentPet);
  };
  screen.on("display-removed", recoverPetWindow);
  screen.on("display-metrics-changed", recoverPetWindow);
}

function snapshot(): PetWindowState {
  const visible = Boolean(petWindow && !petWindow.isDestroyed() && petWindow.isVisible());

  return {
    visible,
    clickThrough,
    petId: visible ? currentPet?.id : undefined
  };
}

function emitStateChanged(): PetWindowState {
  const state = snapshot();

  for (const listener of stateListeners) {
    listener(state);
  }

  return state;
}

function emitCursorMoved(): void {
  if (!petWindow || petWindow.isDestroyed()) {
    return;
  }

  const point = screen.getCursorScreenPoint();
  const [windowX, windowY] = petWindow.getPosition();

  petWindow.webContents.send("pet-window:cursor-moved", {
    screenX: point.x,
    screenY: point.y,
    windowX: point.x - windowX,
    windowY: point.y - windowY
  });
}

function startCursorTracking(): void {
  if (cursorTrackingTimer) {
    return;
  }

  emitCursorMoved();
  cursorTrackingTimer = setInterval(emitCursorMoved, cursorTrackingIntervalMs);
}

function stopCursorTracking(): void {
  if (!cursorTrackingTimer) {
    return;
  }

  clearInterval(cursorTrackingTimer);
  cursorTrackingTimer = undefined;
}

export function onPetWindowStateChanged(listener: (state: PetWindowState) => void): () => void {
  stateListeners.add(listener);

  return () => {
    stateListeners.delete(listener);
  };
}

function createPetWindow(payload: DesktopPetPayload): BrowserWindow {
  registerDisplayRecoveryListeners();
  const preloadPath = path.join(__dirname, "../preload/pet.js");
  const useDefaultPosition = resetPositionOnNextCreate;
  const initialBounds = getInitialPetWindowBounds(payload, useDefaultPosition);

  const createdWindow = new BrowserWindow({
    width: initialBounds.width,
    height: initialBounds.height,
    x: initialBounds.x,
    y: initialBounds.y,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    skipTaskbar: true,
    hasShadow: false,
    backgroundColor: "#00000000",
    title: "桌宠窗口",
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      navigateOnDragDrop: false,
      // The pet stays visible above foreground games and must continue painting
      // the hover-only unlock control while this window is blurred.
      backgroundThrottling: false
    }
  });
  resetPositionOnNextCreate = false;
  pendingDefaultPositionWindow = useDefaultPosition ? createdWindow : undefined;
  hardenWindowNavigation(createdWindow);

  createdWindow.on("closed", () => {
    if (petWindow !== createdWindow) {
      return;
    }

    if (pendingPetWindowLoad?.window === createdWindow) {
      pendingPetWindowLoad = undefined;
    }
    if (committedPetWindow?.window === createdWindow) {
      committedPetWindow = null;
    }
    if (pendingDefaultPositionWindow === createdWindow) {
      pendingDefaultPositionWindow = undefined;
    }
    if (pendingDesktopScalePersistence) {
      void flushPendingPetWindowDesktopScalePersistence();
    }
    stopCursorTracking();
    resetPositionOnNextCreate = true;
    petWindow = null;
    clickThrough = false;
    clickThroughControlInteractive = false;
    pointerOverInteractiveRegion = true;
    lastAppliedIgnoreMouseEvents = undefined;
    dragStart = null;
    pendingSourcePreview = undefined;
    activeSourcePreview = undefined;
    emitStateChanged();
  });
  const reapplyWindowState = (): void => {
    applyPetWindowState();
    enforcePetWindowSize(currentPet);
  };
  createdWindow.on("show", reapplyWindowState);
  createdWindow.on("focus", reapplyWindowState);
  createdWindow.on("blur", reapplyWindowState);
  createdWindow.on("restore", reapplyWindowState);

  petWindow = createdWindow;
  pointerOverInteractiveRegion = true;
  lastAppliedIgnoreMouseEvents = undefined;
  applyPetWindowState();

  return createdWindow;
}

export async function showPetWindow(payload: DesktopPetPayload): Promise<PetWindowState> {
  if (pendingDesktopScalePersistence) {
    void flushPendingPetWindowDesktopScalePersistence();
  }
  const generation = ++petWindowOperationGeneration;
  const targetWindow = petWindow ?? createPetWindow(payload);

  pendingPetWindowLoad = {
    generation,
    window: targetWindow,
    payload
  };
  try {
    await targetWindow.loadURL(getPetWindowUrl(payload));
  } catch (error: unknown) {
    if (
      pendingPetWindowLoad?.generation === generation &&
      pendingPetWindowLoad.window === targetWindow
    ) {
      pendingPetWindowLoad = undefined;
    }

    if (
      generation !== petWindowOperationGeneration ||
      petWindow !== targetWindow ||
      targetWindow.isDestroyed()
    ) {
      return snapshot();
    }

    enforcePetWindowSize(currentPet);

    throw error;
  }

  if (
    generation !== petWindowOperationGeneration ||
    petWindow !== targetWindow ||
    targetWindow.isDestroyed()
  ) {
    return snapshot();
  }

  const committedPayload = pendingPetWindowLoad?.generation === generation
    ? pendingPetWindowLoad.payload
    : payload;
  currentPet = committedPayload;
  committedPetWindow = {
    window: targetWindow,
    petId: committedPayload.id
  };
  if (pendingPetWindowLoad?.generation === generation) {
    pendingPetWindowLoad = undefined;
  }
  applyPetWindowState();
  enforcePetWindowSize(committedPayload);
  if (pendingDefaultPositionWindow === targetWindow) {
    pendingDefaultPositionWindow = undefined;
    persistCurrentPetWindowPositionInBackground(targetWindow.getBounds());
  }
  targetWindow.show();
  targetWindow.focus();
  startCursorTracking();

  return emitStateChanged();
}

function nextSourcePreviewEvent(source: PetExpressionSourceItem): PetWindowSourcePreviewEvent {
  sourcePreviewSequence += 1;

  return {
    id: Date.now() * 1000 + (sourcePreviewSequence % 1000),
    source
  };
}

function emitSourcePreviewFinished(preview: PetWindowSourcePreviewEvent | undefined): void {
  if (!preview) {
    return;
  }

  for (const targetWindow of BrowserWindow.getAllWindows()) {
    targetWindow.webContents.send("pet-window:source-preview-finished", { id: preview.id });
  }
}

export async function previewPetWindowSource(
  payload: DesktopPetPayload,
  source: PetExpressionSourceItem
): Promise<PetWindowSourcePreviewResult> {
  const samePetWindow = Boolean(
    petWindow && !petWindow.isDestroyed() && currentPet?.id === payload.id
  );
  const preview = nextSourcePreviewEvent(source);
  emitSourcePreviewFinished(activeSourcePreview ?? pendingSourcePreview);
  activeSourcePreview = preview;
  pendingSourcePreview = undefined;

  if (!samePetWindow) {
    pendingSourcePreview = preview;
    try {
      const state = await showPetWindow(payload);

      return { ok: state.visible, state, previewId: state.visible ? preview.id : undefined };
    } catch {
      if (pendingSourcePreview === preview) {
        pendingSourcePreview = undefined;
      }
      if (activeSourcePreview === preview) {
        activeSourcePreview = undefined;
      }

      return {
        ok: false,
        message: "桌面预览窗口未能启动。",
        state: snapshot()
      };
    }
  }

  currentPet = payload;
  enforcePetWindowSize(currentPet);
  applyPetWindowState();
  petWindow?.show();
  petWindow?.focus();
  startCursorTracking();
  petWindow?.webContents.send("pet-window:preview-source", preview);

  return { ok: true, state: emitStateChanged(), previewId: preview.id };
}

export function consumePendingPetWindowSourcePreview(): PetWindowSourcePreviewEvent | undefined {
  const preview = pendingSourcePreview;
  pendingSourcePreview = undefined;

  return preview;
}

export function completePetWindowSourcePreview(sender: WebContents, previewId: number): void {
  if (!isPetWindowWebContents(sender) || activeSourcePreview?.id !== previewId) {
    return;
  }

  const preview = activeSourcePreview;
  activeSourcePreview = undefined;
  emitSourcePreviewFinished(preview);
}

export async function showExistingPetWindow(): Promise<PetWindowState> {
  if (!petWindow && currentPet) {
    return showPetWindow(currentPet);
  }

  if (petWindow) {
    applyPetWindowState();
    enforcePetWindowSize(currentPet);
    petWindow.show();
  }

  return emitStateChanged();
}

export async function closePetWindow(options: ClosePetWindowOptions = {}): Promise<PetWindowState> {
  const generation = petWindowOperationGeneration;
  const targetWindow = petWindow;

  if (!targetWindow || targetWindow.isDestroyed()) {
    return emitStateChanged();
  }

  if (closeOperation?.generation === generation) {
    return closeOperation.promise;
  }

  const playEffect =
    options.playEffect ?? hasConfiguredPetEvent(currentPet?.definition, "closing");
  const promise = (async (): Promise<PetWindowState> => {
    if (pendingDesktopScalePersistence || inFlightDesktopScalePersistence) {
      await flushPendingPetWindowDesktopScalePersistence();
    }

    targetWindow.setIgnoreMouseEvents(false);

    if (playEffect) {
      targetWindow.webContents.send("pet-window:play-close-effect");
      await new Promise((resolve) => setTimeout(resolve, closeEffectDurationMs));
    }

    if (
      generation !== petWindowOperationGeneration ||
      petWindow !== targetWindow ||
      targetWindow.isDestroyed()
    ) {
      return snapshot();
    }

    targetWindow.destroy();

    if (petWindow === targetWindow) {
      stopCursorTracking();
      petWindow = null;
      clickThrough = false;
      clickThroughControlInteractive = false;
      pointerOverInteractiveRegion = true;
      lastAppliedIgnoreMouseEvents = undefined;
      dragStart = null;
      pendingSourcePreview = undefined;
      activeSourcePreview = undefined;
      return emitStateChanged();
    }

    return snapshot();
  })();

  closeOperation = {
    generation,
    promise
  };

  try {
    return await promise;
  } finally {
    if (closeOperation?.promise === promise) {
      closeOperation = undefined;
    }
  }
}

export function setPetWindowClickThrough(value: boolean): PetWindowState {
  clickThrough = value;
  clickThroughControlInteractive = false;
  applyPetWindowState();
  return emitStateChanged();
}

export function togglePetWindowClickThrough(): PetWindowState {
  return setPetWindowClickThrough(!clickThrough);
}

export function getPetWindowState(): PetWindowState {
  return snapshot();
}

export function getCurrentPetWindowPayload(): DesktopPetPayload | undefined {
  if (
    pendingPetWindowLoad &&
    pendingPetWindowLoad.generation === petWindowOperationGeneration &&
    pendingPetWindowLoad.window === petWindow &&
    !pendingPetWindowLoad.window.isDestroyed()
  ) {
    return pendingPetWindowLoad.payload;
  }

  return currentPet ?? undefined;
}

export function getBoundPetWindowPayload(sender: WebContents): DesktopPetPayload | undefined {
  if (!isPetWindowWebContents(sender)) {
    return undefined;
  }

  if (
    pendingPetWindowLoad &&
    pendingPetWindowLoad.generation === petWindowOperationGeneration &&
    pendingPetWindowLoad.window === petWindow &&
    !pendingPetWindowLoad.window.isDestroyed()
  ) {
    return undefined;
  }

  return currentPet ?? undefined;
}

export function isUnloadingPetWindowSender(sender: WebContents, petId: string): boolean {
  return Boolean(
    isPetWindowWebContents(sender) &&
      pendingPetWindowLoad &&
      pendingPetWindowLoad.generation === petWindowOperationGeneration &&
      pendingPetWindowLoad.window === petWindow &&
      !pendingPetWindowLoad.window.isDestroyed() &&
      committedPetWindow?.window === pendingPetWindowLoad.window &&
      committedPetWindow.petId === petId
  );
}

export function isPetWindowWebContents(sender: WebContents): boolean {
  return Boolean(petWindow && !petWindow.isDestroyed() && petWindow.webContents === sender);
}

export function updateCurrentPetWindowPayload(payload: DesktopPetPayload): DesktopPetPayload | undefined {
  if (pendingPetWindowLoad?.payload.id === payload.id) {
    pendingPetWindowLoad = {
      ...pendingPetWindowLoad,
      payload
    };
  }

  if (!currentPet || currentPet.id !== payload.id) {
    return getCurrentPetWindowPayload();
  }

  desktopScaleWriteSequence += 1;
  clearPendingDesktopScalePersistence();
  currentPet = payload;
  enforcePetWindowSize(currentPet);

  return currentPet;
}

export function clearCurrentPetWindowPayload(petId?: string): void {
  if (!petId || pendingDesktopScalePersistence?.petId === petId) {
    desktopScaleWriteSequence += 1;
    clearPendingDesktopScalePersistence();
  }

  if (pendingPetWindowLoad && (!petId || pendingPetWindowLoad.payload.id === petId)) {
    pendingPetWindowLoad = undefined;
  }

  if (committedPetWindow && (!petId || committedPetWindow.petId === petId)) {
    committedPetWindow = null;
  }

  if (!currentPet || (petId && currentPet.id !== petId)) {
    return;
  }

  currentPet = null;
}

export function setPetWindowDesktopScale(
  sender: WebContents,
  scale: number,
  onPersisted?: (pet: PetDefinition) => void
): PetWindowScaleResult {
  const payload = getBoundPetWindowPayload(sender);

  if (
    !payload ||
    !payload.definition ||
    !petWindow ||
    petWindow.isDestroyed() ||
    clickThrough ||
    dragStart
  ) {
    return {
      ok: false,
      desktopScale: getDesktopScale(currentPet)
    };
  }

  const nextScale = normalizePetDesktopScale(scale);
  const currentScale = getDesktopScale(payload);

  if (nextScale === currentScale) {
    return {
      ok: true,
      desktopScale: nextScale
    };
  }

  // The outer transparent stage stays at a fixed envelope during interactive
  // scaling so Windows DWM never shifts the window ahead of WebGL frames.
  currentPet = {
    ...payload,
    definition: {
      ...payload.definition,
      uiSettings: {
        theme: payload.definition.uiSettings?.theme ?? "soft",
        ...payload.definition.uiSettings,
        desktopScale: nextScale
      }
    }
  };

  if (pendingDesktopScalePersistence?.timer) {
    clearTimeout(pendingDesktopScalePersistence.timer);
  }

  desktopScaleWriteSequence += 1;
  const sequence = desktopScaleWriteSequence;
  const entry: NonNullable<typeof pendingDesktopScalePersistence> = {
    petId: payload.id,
    sequence,
    desktopScale: nextScale,
    onPersisted
  };
  entry.timer = setTimeout(() => {
    if (pendingDesktopScalePersistence !== entry) {
      return;
    }
    pendingDesktopScalePersistence = undefined;
    void commitDesktopScalePersistenceEntry(entry);
  }, desktopScalePersistDebounceMs);
  pendingDesktopScalePersistence = entry;

  return {
    ok: true,
    desktopScale: nextScale
  };
}

export function setPetWindowClickThroughControlInteractive(value: boolean): PetWindowState {
  if (!petWindow || petWindow.isDestroyed()) {
    return snapshot();
  }

  clickThroughControlInteractive = clickThrough && value;
  applyPetWindowState();

  return snapshot();
}

export function setPetWindowPointerInteractive(sender: WebContents, value: boolean): void {
  if (!isPetWindowWebContents(sender) || !petWindow || petWindow.isDestroyed()) {
    return;
  }

  pointerOverInteractiveRegion = Boolean(value);
  if (!clickThrough) {
    applyPetWindowMouseIgnore();
  }
}

export function startPetWindowDrag(point: PetWindowDragPoint): void {
  if (!petWindow || petWindow.isDestroyed() || clickThrough) {
    return;
  }

  if (pendingDesktopScalePersistence) {
    void flushPendingPetWindowDesktopScalePersistence({ includePosition: false });
  }

  enforcePetWindowSize(currentPet);
  const bounds = petWindow.getBounds();
  const dragPoint = getCurrentDragPoint(point);
  dragStart = {
    pointer: dragPoint,
    window: {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height
    }
  };
  applyPetWindowMouseIgnore();
}

export function movePetWindowDrag(point: PetWindowDragPoint): void {
  if (!petWindow || petWindow.isDestroyed() || !dragStart || clickThrough) {
    return;
  }

  const dragPoint = getCurrentDragPoint(point);
  const nextX = dragStart.window.x + dragPoint.x - dragStart.pointer.x;
  const nextY = dragStart.window.y + dragPoint.y - dragStart.pointer.y;
  petWindow.setBounds(
    {
      x: Math.round(nextX),
      y: Math.round(nextY),
      width: dragStart.window.width,
      height: dragStart.window.height
    },
    false
  );
  emitCursorMoved();
}

export async function endPetWindowDrag(): Promise<void> {
  if (!petWindow || petWindow.isDestroyed() || !dragStart) {
    dragStart = null;
    return;
  }

  dragStart = null;
  applyPetWindowMouseIgnore();
  const desktopScale = getDesktopScale(currentPet);
  const bounds = petWindow.getBounds();
  const workArea = screen.getDisplayMatching(
    getActivePetScreenRect(bounds, desktopScale)
  ).workArea;
  const nextBounds = clampPetWindowBoundsToWorkArea(bounds, workArea, desktopScale);

  if (
    bounds.x !== nextBounds.x ||
    bounds.y !== nextBounds.y ||
    bounds.width !== nextBounds.width ||
    bounds.height !== nextBounds.height
  ) {
    petWindow.setBounds(nextBounds, false);
    emitCursorMoved();
  }

  await persistCurrentPetWindowPosition(nextBounds);
}
