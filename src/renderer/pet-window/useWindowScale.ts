import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import {
  normalizePetDesktopScale,
  petDesktopScaleWheelStep,
  stepPetDesktopScale
} from "../../shared/validation/petUiSettings";
import { createWheelStepAccumulator } from "../utils/wheelScale";

interface UseWindowScaleOptions {
  desktopScale: number;
  enabled: boolean;
  isPointOnModel: (point: { clientX: number; clientY: number }) => boolean;
  onScaleApplied: (nextScale: number) => void;
  onUserActivity?: () => void;
}

export interface UseWindowScaleResult {
  surfaceRef: RefObject<HTMLDivElement>;
  scaleIndicatorVisible: boolean;
  scaleIndicatorPercent: number;
  isWheelSessionActiveForPoint: (point: { x: number; y: number }) => boolean;
}

const scaleIndicatorVisibleDurationMs = 900;
const wheelSessionLockDurationMs = 450;
const wheelSessionMaxDriftPx = 12;

export function useWindowScale({
  desktopScale,
  enabled,
  isPointOnModel,
  onScaleApplied,
  onUserActivity
}: UseWindowScaleOptions): UseWindowScaleResult {
  const initialScale = normalizePetDesktopScale(desktopScale);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const committedScaleRef = useRef(initialScale);
  const targetScaleRef = useRef(initialScale);
  const enabledRef = useRef(enabled);
  const isPointOnModelRef = useRef(isPointOnModel);
  const onScaleAppliedRef = useRef(onScaleApplied);
  const onUserActivityRef = useRef(onUserActivity);
  const inFlightRef = useRef(false);
  const scheduledFrameRef = useRef<number | undefined>();
  const requestSequenceRef = useRef(0);
  const wheelAccumulatorRef = useRef(createWheelStepAccumulator());
  const indicatorTimerRef = useRef<number | undefined>();
  const lastWheelSessionRef = useRef<
    | {
        x: number;
        y: number;
        expiresAt: number;
      }
    | undefined
  >();
  const [scaleIndicatorVisible, setScaleIndicatorVisible] = useState(false);
  const [scaleIndicatorPercent, setScaleIndicatorPercent] = useState(
    Math.round(initialScale * 100)
  );

  useLayoutEffect(() => {
    const normalized = normalizePetDesktopScale(desktopScale);
    if (!inFlightRef.current && scheduledFrameRef.current === undefined) {
      committedScaleRef.current = normalized;
      targetScaleRef.current = normalized;
    }
  }, [desktopScale]);

  useLayoutEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  useLayoutEffect(() => {
    isPointOnModelRef.current = isPointOnModel;
  }, [isPointOnModel]);

  useLayoutEffect(() => {
    onScaleAppliedRef.current = onScaleApplied;
  }, [onScaleApplied]);

  useLayoutEffect(() => {
    onUserActivityRef.current = onUserActivity;
  }, [onUserActivity]);

  const isWheelSessionActiveForPoint = useCallback((point: { x: number; y: number }): boolean => {
    const session = lastWheelSessionRef.current;
    if (!session || !enabledRef.current) {
      return false;
    }

    if (window.performance.now() > session.expiresAt) {
      lastWheelSessionRef.current = undefined;
      return false;
    }

    if (Math.hypot(point.x - session.x, point.y - session.y) > wheelSessionMaxDriftPx) {
      lastWheelSessionRef.current = undefined;
      return false;
    }

    return true;
  }, []);

  const cancelScheduledScaleFrame = (): void => {
    if (scheduledFrameRef.current === undefined) {
      return;
    }

    window.cancelAnimationFrame(scheduledFrameRef.current);
    scheduledFrameRef.current = undefined;
  };

  const hideIndicator = (): void => {
    window.clearTimeout(indicatorTimerRef.current);
    indicatorTimerRef.current = undefined;
    setScaleIndicatorVisible(false);
  };

  const showIndicator = (scale: number): void => {
    setScaleIndicatorPercent(Math.round(normalizePetDesktopScale(scale) * 100));
    setScaleIndicatorVisible(true);
    window.clearTimeout(indicatorTimerRef.current);
    indicatorTimerRef.current = window.setTimeout(() => {
      indicatorTimerRef.current = undefined;
      setScaleIndicatorVisible(false);
    }, scaleIndicatorVisibleDurationMs);
  };

  useEffect(() => {
    if (!enabled) {
      cancelScheduledScaleFrame();
      wheelAccumulatorRef.current.reset();
      lastWheelSessionRef.current = undefined;
      targetScaleRef.current = committedScaleRef.current;
      hideIndicator();
    }
  }, [enabled]);

  useEffect(() => {
    const surface = surfaceRef.current;

    if (!surface) {
      return;
    }

    const pumpScaleUpdate = (): void => {
      if (inFlightRef.current || scheduledFrameRef.current !== undefined) {
        return;
      }

      if (targetScaleRef.current === committedScaleRef.current) {
        return;
      }

      scheduledFrameRef.current = window.requestAnimationFrame(() => {
        scheduledFrameRef.current = undefined;

        if (!enabledRef.current || inFlightRef.current) {
          return;
        }

        const nextScale = targetScaleRef.current;
        if (nextScale === committedScaleRef.current) {
          return;
        }

        const petWindowApi = window.desktopPet?.petWindow;
        if (!petWindowApi) {
          return;
        }

        inFlightRef.current = true;
        const sequence = ++requestSequenceRef.current;
        void petWindowApi
          .setDesktopScale(nextScale)
          .then((result) => {
            inFlightRef.current = false;

            if (!result || sequence !== requestSequenceRef.current) {
              return;
            }

            const confirmedScale = normalizePetDesktopScale(result.desktopScale);
            committedScaleRef.current = confirmedScale;
            if (!result.ok) {
              targetScaleRef.current = confirmedScale;
              onScaleAppliedRef.current(confirmedScale);
              showIndicator(confirmedScale);
              return;
            }

            if (targetScaleRef.current !== committedScaleRef.current && enabledRef.current) {
              pumpScaleUpdate();
            } else if (confirmedScale !== targetScaleRef.current) {
              targetScaleRef.current = confirmedScale;
              onScaleAppliedRef.current(confirmedScale);
            }
          })
          .catch(() => {
            inFlightRef.current = false;

            if (sequence !== requestSequenceRef.current) {
              return;
            }

            void petWindowApi.getPayload().then((payload) => {
              if (!payload || sequence !== requestSequenceRef.current) {
                return;
              }
              const fallbackScale = normalizePetDesktopScale(
                payload.definition?.uiSettings?.desktopScale
              );
              committedScaleRef.current = fallbackScale;
              targetScaleRef.current = fallbackScale;
              onScaleAppliedRef.current(fallbackScale);
            });
          });
      });
    };

    const handleWheel = (event: WheelEvent): void => {
      if (!enabledRef.current || (event.buttons & 1) !== 0) {
        return;
      }

      const pointer = { x: event.clientX, y: event.clientY };
      const insideModel =
        isPointOnModelRef.current({ clientX: event.clientX, clientY: event.clientY }) ||
        isWheelSessionActiveForPoint(pointer);
      if (!insideModel) {
        return;
      }

      const steps = wheelAccumulatorRef.current.consume({
        deltaY: event.deltaY,
        deltaMode: event.deltaMode,
        timestampMs:
          Number.isFinite(event.timeStamp) && event.timeStamp > 0
            ? event.timeStamp
            : window.performance.now()
      });

      if (steps === 0) {
        if (event.deltaY !== 0) {
          event.preventDefault();
        }
        return;
      }

      event.preventDefault();
      lastWheelSessionRef.current = {
        x: event.clientX,
        y: event.clientY,
        expiresAt: window.performance.now() + wheelSessionLockDurationMs
      };
      onUserActivityRef.current?.();

      const currentTargetScale = targetScaleRef.current;
      const nextScale = stepPetDesktopScale(
        currentTargetScale,
        steps,
        petDesktopScaleWheelStep
      );
      showIndicator(nextScale);

      if (nextScale === currentTargetScale) {
        return;
      }

      targetScaleRef.current = nextScale;
      // With the fixed transparent stage, update the visual target immediately
      // so Live2D's 60fps damped scaler starts gliding on the very next frame.
      onScaleAppliedRef.current(nextScale);
      pumpScaleUpdate();
    };

    surface.addEventListener("wheel", handleWheel, { passive: false });

    return () => {
      surface.removeEventListener("wheel", handleWheel);
    };
  }, [isWheelSessionActiveForPoint]);

  useEffect(() => {
    return () => {
      requestSequenceRef.current += 1;
      lastWheelSessionRef.current = undefined;
      cancelScheduledScaleFrame();
      window.clearTimeout(indicatorTimerRef.current);
      indicatorTimerRef.current = undefined;
    };
  }, []);

  return {
    surfaceRef,
    scaleIndicatorVisible,
    scaleIndicatorPercent,
    isWheelSessionActiveForPoint
  };
}
