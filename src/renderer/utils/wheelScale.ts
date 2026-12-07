export interface WheelStepInput {
  deltaX?: number;
  deltaY: number;
  deltaMode?: number;
  allowHorizontal?: boolean;
  timestampMs?: number;
}

export interface WheelStepAccumulator {
  consume(input: WheelStepInput): number;
  reset(): void;
}

const wheelLineToPixelScale = 33;
const wheelPageToPixelScale = 100;
const discreteWheelPixelThreshold = 32;
const standardWheelNotchPixels = 100;
const touchpadStepPixelThreshold = 48;
const wheelAccumulationIdleResetMs = 200;
const maxStepsPerWheelEvent = 3;

function normalizeWheelDeltaToPixels(delta: number, deltaMode: number): number {
  if (!Number.isFinite(delta) || delta === 0) {
    return 0;
  }

  if (deltaMode === 1) {
    return delta * wheelLineToPixelScale;
  }

  if (deltaMode === 2) {
    return delta * wheelPageToPixelScale;
  }

  return delta;
}

/**
 * Converts WheelEvent deltas into signed discrete scale steps (+1 enlarge, -1 shrink).
 * Physical mouse notches map 1:1 to single steps while high-resolution touchpads
 * accumulate smoothly until reaching the pixel threshold.
 */
export function createWheelStepAccumulator(): WheelStepAccumulator {
  let accumulatedPixels = 0;
  let lastEventTimestampMs = -Infinity;

  return {
    consume({
      deltaX = 0,
      deltaY,
      deltaMode = 0,
      allowHorizontal = false,
      timestampMs = Date.now()
    }: WheelStepInput): number {
      const verticalPixels = normalizeWheelDeltaToPixels(deltaY, deltaMode);
      const horizontalPixels = allowHorizontal
        ? normalizeWheelDeltaToPixels(deltaX, deltaMode)
        : 0;
      const useHorizontal = verticalPixels === 0 && horizontalPixels !== 0;
      const signedInput = useHorizontal ? horizontalPixels : -verticalPixels;

      if (signedInput === 0) {
        return 0;
      }

      const direction = signedInput > 0 ? 1 : -1;
      const absPixels = Math.abs(signedInput);

      if (absPixels >= discreteWheelPixelThreshold) {
        accumulatedPixels = 0;
        lastEventTimestampMs = timestampMs;
        const steps = Math.min(
          maxStepsPerWheelEvent,
          Math.max(1, Math.round(absPixels / standardWheelNotchPixels))
        );
        return direction * steps;
      }

      if (
        timestampMs - lastEventTimestampMs > wheelAccumulationIdleResetMs ||
        (accumulatedPixels !== 0 && Math.sign(accumulatedPixels) !== direction)
      ) {
        accumulatedPixels = 0;
      }

      lastEventTimestampMs = timestampMs;
      accumulatedPixels += signedInput;

      if (Math.abs(accumulatedPixels) < touchpadStepPixelThreshold) {
        return 0;
      }

      const steps = Math.min(
        maxStepsPerWheelEvent,
        Math.trunc(Math.abs(accumulatedPixels) / touchpadStepPixelThreshold)
      );
      accumulatedPixels -= direction * steps * touchpadStepPixelThreshold;
      return direction * steps;
    },
    reset(): void {
      accumulatedPixels = 0;
      lastEventTimestampMs = -Infinity;
    }
  };
}
