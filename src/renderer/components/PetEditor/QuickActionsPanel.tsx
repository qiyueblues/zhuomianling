import { RotateCcw } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { LocalPetSaveResult, PetDefinition } from "../../../shared/types/pet";
import {
  defaultPetDesktopScale,
  maxPetDesktopScale,
  minPetDesktopScale,
  normalizePetDesktopScale,
  petDesktopScaleStep,
  petDesktopScaleWheelStep,
  stepPetDesktopScale
} from "../../../shared/validation/petUiSettings";
import { createWheelStepAccumulator } from "../../utils/wheelScale";
import { PanelSaveActions } from "./EditorShared";

const defaultClickThroughOpacity = 0.45;
const minClickThroughOpacity = 0.2;
const maxClickThroughOpacity = 1;
const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

function normalizeClickThroughOpacity(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return defaultClickThroughOpacity;
  }

  return Math.min(maxClickThroughOpacity, Math.max(minClickThroughOpacity, Math.round(value * 100) / 100));
}

export interface QuickActionsSettingsValues {
  clickThroughOpacity: number;
  cursorFollowEnabled: boolean;
  desktopScale: number;
}

export function hasQuickActionsSettingsChanges(
  current: QuickActionsSettingsValues,
  saved: QuickActionsSettingsValues
): boolean {
  return (
    current.clickThroughOpacity !== saved.clickThroughOpacity ||
    current.cursorFollowEnabled !== saved.cursorFollowEnabled ||
    current.desktopScale !== saved.desktopScale
  );
}

export function QuickActionsPanel({
  pet,
  onSavedPet,
  onDirtyChange
}: {
  pet: PetDefinition;
  onSavedPet?: (pet: PetDefinition) => void;
  onDirtyChange: (dirty: boolean) => void;
}): JSX.Element {
  const currentOpacity = normalizeClickThroughOpacity(pet.uiSettings?.clickThroughOpacity);
  const currentCursorFollowEnabled = pet.uiSettings?.cursorFollowEnabled !== false;
  const currentDesktopScale = normalizePetDesktopScale(pet.uiSettings?.desktopScale);
  const [savedOpacity, setSavedOpacity] = useState(currentOpacity);
  const [selectedOpacity, setSelectedOpacity] = useState(currentOpacity);
  const [savedCursorFollowEnabled, setSavedCursorFollowEnabled] = useState(currentCursorFollowEnabled);
  const [cursorFollowEnabled, setCursorFollowEnabled] = useState(currentCursorFollowEnabled);
  const [savedDesktopScale, setSavedDesktopScale] = useState(currentDesktopScale);
  const [selectedDesktopScale, setSelectedDesktopScale] = useState(currentDesktopScale);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<LocalPetSaveResult | undefined>();
  const scaleSliderRowRef = useRef<HTMLDivElement>(null);
  const wheelAccumulatorRef = useRef(createWheelStepAccumulator());
  const latestValuesRef = useRef<QuickActionsSettingsValues>({
    clickThroughOpacity: currentOpacity,
    cursorFollowEnabled: currentCursorFollowEnabled,
    desktopScale: currentDesktopScale
  });
  const latestSavedValuesRef = useRef<QuickActionsSettingsValues>({
    clickThroughOpacity: currentOpacity,
    cursorFollowEnabled: currentCursorFollowEnabled,
    desktopScale: currentDesktopScale
  });
  const onDirtyChangeRef = useRef(onDirtyChange);

  useIsomorphicLayoutEffect(() => {
    latestValuesRef.current = {
      clickThroughOpacity: selectedOpacity,
      cursorFollowEnabled,
      desktopScale: selectedDesktopScale
    };
  }, [selectedOpacity, cursorFollowEnabled, selectedDesktopScale]);

  useIsomorphicLayoutEffect(() => {
    latestSavedValuesRef.current = {
      clickThroughOpacity: savedOpacity,
      cursorFollowEnabled: savedCursorFollowEnabled,
      desktopScale: savedDesktopScale
    };
  }, [savedOpacity, savedCursorFollowEnabled, savedDesktopScale]);

  useIsomorphicLayoutEffect(() => {
    onDirtyChangeRef.current = onDirtyChange;
  }, [onDirtyChange]);

  useEffect(() => {
    const nextOpacity = normalizeClickThroughOpacity(pet.uiSettings?.clickThroughOpacity);
    setSavedOpacity(nextOpacity);
    setSelectedOpacity(nextOpacity);
    const nextCursorFollowEnabled = pet.uiSettings?.cursorFollowEnabled !== false;
    setSavedCursorFollowEnabled(nextCursorFollowEnabled);
    setCursorFollowEnabled(nextCursorFollowEnabled);
    const nextDesktopScale = normalizePetDesktopScale(pet.uiSettings?.desktopScale);
    setSavedDesktopScale(nextDesktopScale);
    setSelectedDesktopScale(nextDesktopScale);
    wheelAccumulatorRef.current.reset();
    setResult(undefined);
    onDirtyChange(false);
  }, [
    pet.id,
    pet.uiSettings?.clickThroughOpacity,
    pet.uiSettings?.cursorFollowEnabled,
    pet.uiSettings?.desktopScale,
    onDirtyChange
  ]);

  useEffect(() => {
    const sliderRow = scaleSliderRowRef.current;

    if (!sliderRow) {
      return;
    }

    const handleWheel = (event: WheelEvent): void => {
      if (event.deltaY === 0 && event.deltaX === 0) {
        return;
      }

      event.preventDefault();
      const steps = wheelAccumulatorRef.current.consume({
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        deltaMode: event.deltaMode,
        allowHorizontal: true,
        timestampMs:
          Number.isFinite(event.timeStamp) && event.timeStamp > 0
            ? event.timeStamp
            : window.performance.now()
      });

      if (steps === 0) {
        return;
      }

      const currentValues = latestValuesRef.current;
      const nextDesktopScale = stepPetDesktopScale(
        currentValues.desktopScale,
        steps,
        petDesktopScaleWheelStep
      );

      if (nextDesktopScale === currentValues.desktopScale) {
        return;
      }

      const nextValues: QuickActionsSettingsValues = {
        ...currentValues,
        desktopScale: nextDesktopScale
      };
      latestValuesRef.current = nextValues;
      setSelectedDesktopScale(nextDesktopScale);
      setResult(undefined);
      onDirtyChangeRef.current(
        hasQuickActionsSettingsChanges(nextValues, latestSavedValuesRef.current)
      );
    };

    sliderRow.addEventListener("wheel", handleWheel, { passive: false });

    return () => {
      sliderRow.removeEventListener("wheel", handleWheel);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const unsubscribe = window.desktopPet?.petConfig.onChanged((changedPet) => {
      if (!changedPet || changedPet.id !== pet.id) {
        return;
      }

      const nextDesktopScale = normalizePetDesktopScale(changedPet.uiSettings?.desktopScale);
      const previousSavedValues = latestSavedValuesRef.current;

      if (nextDesktopScale === previousSavedValues.desktopScale) {
        return;
      }

      const currentValues = latestValuesRef.current;
      const wasScaleEditedLocally =
        currentValues.desktopScale !== previousSavedValues.desktopScale;
      const nextSavedValues: QuickActionsSettingsValues = {
        ...previousSavedValues,
        desktopScale: nextDesktopScale
      };
      const nextValues: QuickActionsSettingsValues = wasScaleEditedLocally
        ? currentValues
        : {
            ...currentValues,
            desktopScale: nextDesktopScale
          };

      latestSavedValuesRef.current = nextSavedValues;
      latestValuesRef.current = nextValues;
      setSavedDesktopScale(nextDesktopScale);
      if (!wasScaleEditedLocally) {
        setSelectedDesktopScale(nextDesktopScale);
      }
      onDirtyChangeRef.current(hasQuickActionsSettingsChanges(nextValues, nextSavedValues));
    });

    return () => {
      unsubscribe?.();
    };
  }, [pet.id]);

  const savedValues: QuickActionsSettingsValues = {
    clickThroughOpacity: savedOpacity,
    cursorFollowEnabled: savedCursorFollowEnabled,
    desktopScale: savedDesktopScale
  };
  const markDirty = (nextValues: QuickActionsSettingsValues): void => {
    setResult(undefined);
    onDirtyChange(hasQuickActionsSettingsChanges(nextValues, savedValues));
  };

  const saveQuickActions = async (): Promise<void> => {
    if (pet.id === "new-pet") {
      setResult({ ok: false, message: "请先保存基础信息，再保存快捷操作。" });
      return;
    }

    setSaving(true);
    setResult(undefined);

    try {
      const saveResult = await window.desktopPet?.petConfig.saveUiSettings({
        petId: pet.id,
        theme: pet.uiSettings?.theme ?? "soft",
        customTheme: pet.uiSettings?.customTheme,
        clickThroughOpacity: selectedOpacity,
        cursorFollowEnabled,
        desktopScale: selectedDesktopScale
      });

      if (!saveResult) {
        return;
      }

      setResult(saveResult);

      if (saveResult.ok && saveResult.pet) {
        const nextOpacity = normalizeClickThroughOpacity(saveResult.pet.uiSettings?.clickThroughOpacity);
        setSavedOpacity(nextOpacity);
        setSelectedOpacity(nextOpacity);
        const nextCursorFollowEnabled = saveResult.pet.uiSettings?.cursorFollowEnabled !== false;
        setSavedCursorFollowEnabled(nextCursorFollowEnabled);
        setCursorFollowEnabled(nextCursorFollowEnabled);
        const nextDesktopScale = normalizePetDesktopScale(
          saveResult.pet.uiSettings?.desktopScale
        );
        setSavedDesktopScale(nextDesktopScale);
        setSelectedDesktopScale(nextDesktopScale);
        onDirtyChange(false);
        onSavedPet?.(saveResult.pet);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="editorPanel quickActionsEditorPanel">
      <div className="panelTitleRow">
        <div>
          <h2>快捷操作</h2>
          <p>调整桌宠在桌面上的大小、穿透效果和视线跟随。</p>
        </div>
      </div>

      <section className="quickActionsPanel" aria-label="快捷操作设置">
        <fieldset className="settingsField quickActionScaleField">
          <legend>桌宠大小</legend>
          <div className="quickActionFieldHeader">
            <p>调整桌宠窗口和模型在桌面上的整体尺寸，保存后立即生效。</p>
            <button
              className="secondaryAction quickActionResetButton"
              type="button"
              disabled={selectedDesktopScale === defaultPetDesktopScale}
              onClick={() => {
                setSelectedDesktopScale(defaultPetDesktopScale);
                markDirty({
                  clickThroughOpacity: selectedOpacity,
                  cursorFollowEnabled,
                  desktopScale: defaultPetDesktopScale
                });
              }}
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>恢复 100%</span>
            </button>
          </div>
          <div className="desktopScaleRangeControl quickActionSliderRow" ref={scaleSliderRowRef}>
            <span aria-hidden="true">70%</span>
            <input
              id="desktop-pet-scale"
              className="editorSlider"
              type="range"
              min={Math.round(minPetDesktopScale * 100)}
              max={Math.round(maxPetDesktopScale * 100)}
              step={Math.round(petDesktopScaleStep * 100)}
              value={Math.round(selectedDesktopScale * 100)}
              style={{
                "--attr-min": Math.round(minPetDesktopScale * 100),
                "--attr-max": Math.round(maxPetDesktopScale * 100),
                "--control-value": Math.round(selectedDesktopScale * 100)
              } as CSSProperties}
              aria-label="桌宠大小"
              aria-describedby="desktop-pet-scale-note"
              aria-valuetext={`${Math.round(selectedDesktopScale * 100)}%`}
              onChange={(event) => {
                const nextDesktopScale = normalizePetDesktopScale(
                  Number(event.target.value) / 100
                );
                setSelectedDesktopScale(nextDesktopScale);
                markDirty({
                  clickThroughOpacity: selectedOpacity,
                  cursorFollowEnabled,
                  desktopScale: nextDesktopScale
                });
              }}
            />
            <span aria-hidden="true">150%</span>
            <strong className="quickActionValuePill" aria-live="polite">
              {Math.round(selectedDesktopScale * 100)}%
            </strong>
          </div>
          <p className="settingsFieldNote" id="desktop-pet-scale-note">
            支持 1% 精细拖动、滑块滚轮微调（每格 2%），也可在桌面悬停桌宠直接滚轮平滑缩放；屏幕空间不足时会自动等比缩小。
          </p>
        </fieldset>
        <fieldset className="settingsField quickActionOpacityField">
          <legend>点击穿透</legend>
          <div className="quickActionFieldHeader">
            <p>开启穿透时，聊天框会关闭，桌宠会保持可见但不遮挡后方文字。</p>
          </div>
          <label className="quickActionRangeLabel" htmlFor="click-through-opacity">
            穿透后透明度
          </label>
          <div className="rangeControl quickActionSliderRow">
            <span aria-hidden="true">20%</span>
            <input
              id="click-through-opacity"
              className="editorSlider"
              type="range"
              min={minClickThroughOpacity * 100}
              max={maxClickThroughOpacity * 100}
              step="5"
              value={Math.round(selectedOpacity * 100)}
              style={{
                "--attr-min": minClickThroughOpacity * 100,
                "--attr-max": maxClickThroughOpacity * 100,
                "--control-value": Math.round(selectedOpacity * 100)
              } as CSSProperties}
              aria-describedby="click-through-opacity-note"
              aria-valuetext={`${Math.round(selectedOpacity * 100)}%`}
              onChange={(event) => {
                const nextOpacity = normalizeClickThroughOpacity(Number(event.target.value) / 100);
                setSelectedOpacity(nextOpacity);
                markDirty({
                  clickThroughOpacity: nextOpacity,
                  cursorFollowEnabled,
                  desktopScale: selectedDesktopScale
                });
              }}
            />
            <span aria-hidden="true">100%</span>
            <strong className="quickActionValuePill" aria-live="polite">
              {Math.round(selectedOpacity * 100)}%
            </strong>
          </div>
          <p className="settingsFieldNote" id="click-through-opacity-note">
            数值越低，开启穿透后越容易看清桌宠后方的内容。
          </p>
        </fieldset>
        <div className="settingsToggleRow">
          <div className="quickActionToggleCopy">
            <h3>鼠标光标跟随</h3>
            <p>开启后，模型会随桌面鼠标光标转头和移动视线；关闭不影响拖拽。</p>
          </div>
          <button
            className={cursorFollowEnabled ? "settingsToggle active" : "settingsToggle"}
            type="button"
            role="switch"
            aria-checked={cursorFollowEnabled}
            aria-label="鼠标光标跟随"
            onClick={() => {
              const nextValue = !cursorFollowEnabled;
              setCursorFollowEnabled(nextValue);
              markDirty({
                clickThroughOpacity: selectedOpacity,
                cursorFollowEnabled: nextValue,
                desktopScale: selectedDesktopScale
              });
            }}
          >
            <span aria-hidden="true" />
          </button>
        </div>
      </section>

      <PanelSaveActions
        onSave={() => void saveQuickActions()}
        saving={saving}
        result={result}
        saved={Boolean(result?.ok)}
      />
    </div>
  );
}
