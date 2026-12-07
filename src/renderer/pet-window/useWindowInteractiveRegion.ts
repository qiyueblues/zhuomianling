import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { Live2DCanvasRect } from "../live2d/live2dModelBounds";

export const modelHitPaddingPx = 12;
export const modelHitLeaveHysteresisPx = 4;
const overlayHitPaddingPx = 2;

const interactiveOverlaySelectors = [
  ".petChatPanel",
  ".screenMonitorStatusChip",
  ".screenMonitorDebugPanel",
  ".screenMonitorPopover",
  ".moodMeter"
] as const;

export interface Point2D {
  x: number;
  y: number;
}

export interface InteractiveRegionEvaluationInput {
  point: Point2D | undefined;
  viewportWidth: number;
  viewportHeight: number;
  modelBounds: Live2DCanvasRect | undefined;
  fallbackModelRects: readonly Live2DCanvasRect[];
  overlayRects: readonly Live2DCanvasRect[];
  radialMenuOpen: boolean;
  pointerDown: boolean;
  wheelSessionLocked: boolean;
  wasInteractive: boolean;
}

export function isPointInsidePaddedRect(
  point: Point2D,
  rect: Live2DCanvasRect | undefined,
  paddingPx: number
): boolean {
  if (
    !rect ||
    !Number.isFinite(rect.left) ||
    !Number.isFinite(rect.top) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return false;
  }

  return (
    point.x >= rect.left - paddingPx &&
    point.x <= rect.left + rect.width + paddingPx &&
    point.y >= rect.top - paddingPx &&
    point.y <= rect.top + rect.height + paddingPx
  );
}

export function isPointInsideInteractiveRegion({
  point,
  viewportWidth,
  viewportHeight,
  modelBounds,
  fallbackModelRects,
  overlayRects,
  radialMenuOpen,
  pointerDown,
  wheelSessionLocked,
  wasInteractive
}: InteractiveRegionEvaluationInput): boolean {
  if (pointerDown || radialMenuOpen || wheelSessionLocked) {
    return true;
  }

  if (
    !point ||
    !Number.isFinite(point.x) ||
    !Number.isFinite(point.y) ||
    point.x < 0 ||
    point.y < 0 ||
    point.x > viewportWidth ||
    point.y > viewportHeight
  ) {
    return false;
  }

  for (const overlayRect of overlayRects) {
    if (isPointInsidePaddedRect(point, overlayRect, overlayHitPaddingPx)) {
      return true;
    }
  }

  const modelPadding = wasInteractive
    ? modelHitPaddingPx + modelHitLeaveHysteresisPx
    : modelHitPaddingPx;

  if (modelBounds) {
    return isPointInsidePaddedRect(point, modelBounds, modelPadding);
  }

  for (const fallbackRect of fallbackModelRects) {
    if (isPointInsidePaddedRect(point, fallbackRect, overlayHitPaddingPx)) {
      return true;
    }
  }

  return false;
}

function toCanvasRect(element: Element | null): Live2DCanvasRect | undefined {
  if (!element) {
    return undefined;
  }

  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return undefined;
  }

  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height
  };
}

function readOverlayRects(): Live2DCanvasRect[] {
  const rects: Live2DCanvasRect[] = [];

  for (const selector of interactiveOverlaySelectors) {
    const elements = document.querySelectorAll(selector);
    for (const element of elements) {
      const rect = toCanvasRect(element);
      if (rect) {
        rects.push(rect);
      }
    }
  }

  return rects;
}

function readFallbackModelRects(): Live2DCanvasRect[] {
  const loaderOrError = [
    toCanvasRect(document.querySelector(".live2dLoader")),
    toCanvasRect(document.querySelector(".live2dError"))
  ].filter((rect): rect is Live2DCanvasRect => Boolean(rect));

  if (loaderOrError.length > 0) {
    return loaderOrError;
  }

  const hostRect = toCanvasRect(document.querySelector(".live2dHost"));
  return hostRect ? [hostRect] : [];
}

interface UseWindowInteractiveRegionOptions {
  clickThrough: boolean;
  closingEffect: boolean;
  radialMenuOpen: boolean;
  chatOpen: boolean;
  moodMeterOpen: boolean;
  screenMonitorOpen: boolean;
  modelBounds: Live2DCanvasRect | undefined;
  isWheelSessionActiveForPoint: (point: Point2D) => boolean;
}

export interface UseWindowInteractiveRegionResult {
  isPointOnModel: (point: { clientX: number; clientY: number }) => boolean;
  updateFromCursorPoint: (windowX: number, windowY: number) => void;
}

export function useWindowInteractiveRegion({
  clickThrough,
  closingEffect,
  radialMenuOpen,
  chatOpen,
  moodMeterOpen,
  screenMonitorOpen,
  modelBounds,
  isWheelSessionActiveForPoint
}: UseWindowInteractiveRegionOptions): UseWindowInteractiveRegionResult {
  const clickThroughRef = useRef(clickThrough);
  const closingEffectRef = useRef(closingEffect);
  const radialMenuOpenRef = useRef(radialMenuOpen);
  const modelBoundsRef = useRef<Live2DCanvasRect | undefined>(modelBounds);
  const isWheelSessionActiveForPointRef = useRef(isWheelSessionActiveForPoint);
  const pointerDownRef = useRef(false);
  const lastPointRef = useRef<Point2D | undefined>();
  const lastSentInteractiveRef = useRef<boolean | undefined>(undefined);

  useLayoutEffect(() => {
    clickThroughRef.current = clickThrough;
  }, [clickThrough]);

  useLayoutEffect(() => {
    closingEffectRef.current = closingEffect;
  }, [closingEffect]);

  useLayoutEffect(() => {
    radialMenuOpenRef.current = radialMenuOpen;
  }, [radialMenuOpen]);

  useLayoutEffect(() => {
    modelBoundsRef.current = modelBounds;
  }, [modelBounds]);

  useLayoutEffect(() => {
    isWheelSessionActiveForPointRef.current = isWheelSessionActiveForPoint;
  }, [isWheelSessionActiveForPoint]);

  const sendInteractive = useCallback((interactive: boolean): void => {
    if (lastSentInteractiveRef.current === interactive) {
      return;
    }

    lastSentInteractiveRef.current = interactive;
    window.desktopPet?.petWindow.setPointerInteractive(interactive);
  }, []);

  const evaluatePoint = useCallback(
    (point: Point2D | undefined): void => {
      if (clickThroughRef.current) {
        return;
      }

      if (closingEffectRef.current) {
        sendInteractive(false);
        return;
      }

      const nextInteractive = isPointInsideInteractiveRegion({
        point,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        modelBounds: modelBoundsRef.current,
        fallbackModelRects: modelBoundsRef.current ? [] : readFallbackModelRects(),
        overlayRects: readOverlayRects(),
        radialMenuOpen: radialMenuOpenRef.current,
        pointerDown: pointerDownRef.current,
        wheelSessionLocked: Boolean(point && isWheelSessionActiveForPointRef.current(point)),
        wasInteractive: lastSentInteractiveRef.current === true
      });

      sendInteractive(nextInteractive);
    },
    [sendInteractive]
  );

  const updateFromCursorPoint = useCallback(
    (windowX: number, windowY: number): void => {
      const point = { x: windowX, y: windowY };
      lastPointRef.current = point;
      evaluatePoint(point);
    },
    [evaluatePoint]
  );

  const isPointOnModel = useCallback(
    (point: { clientX: number; clientY: number }): boolean => {
      const candidate = { x: point.clientX, y: point.clientY };
      if (modelBoundsRef.current) {
        return isPointInsidePaddedRect(candidate, modelBoundsRef.current, modelHitPaddingPx);
      }

      return readFallbackModelRects().some((rect) =>
        isPointInsidePaddedRect(candidate, rect, overlayHitPaddingPx)
      );
    },
    []
  );

  useEffect(() => {
    const onForwardedMove = (event: MouseEvent): void => {
      const point = { x: event.clientX, y: event.clientY };
      lastPointRef.current = point;
      evaluatePoint(point);
    };

    const onPointerDown = (event: PointerEvent): void => {
      if (clickThroughRef.current || closingEffectRef.current) {
        return;
      }
      pointerDownRef.current = true;
      lastPointRef.current = { x: event.clientX, y: event.clientY };
      sendInteractive(true);
    };

    const onPointerRelease = (event: PointerEvent): void => {
      pointerDownRef.current = false;
      const point = { x: event.clientX, y: event.clientY };
      lastPointRef.current = point;
      evaluatePoint(point);
    };

    const onWindowBlur = (): void => {
      pointerDownRef.current = false;
      evaluatePoint(lastPointRef.current);
    };

    const onDocumentLeave = (): void => {
      if (!pointerDownRef.current && !radialMenuOpenRef.current) {
        lastPointRef.current = undefined;
        evaluatePoint(undefined);
      }
    };

    window.addEventListener("mousemove", onForwardedMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("pointerup", onPointerRelease, { passive: true });
    window.addEventListener("pointercancel", onPointerRelease, { passive: true });
    window.addEventListener("blur", onWindowBlur);
    document.addEventListener("mouseleave", onDocumentLeave);

    return () => {
      window.removeEventListener("mousemove", onForwardedMove);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerRelease);
      window.removeEventListener("pointercancel", onPointerRelease);
      window.removeEventListener("blur", onWindowBlur);
      document.removeEventListener("mouseleave", onDocumentLeave);
    };
  }, [evaluatePoint, sendInteractive]);

  useEffect(() => {
    if (clickThrough) {
      pointerDownRef.current = false;
      lastSentInteractiveRef.current = undefined;
      return;
    }

    evaluatePoint(lastPointRef.current);
  }, [
    chatOpen,
    clickThrough,
    closingEffect,
    evaluatePoint,
    modelBounds,
    moodMeterOpen,
    radialMenuOpen,
    screenMonitorOpen
  ]);

  return {
    isPointOnModel,
    updateFromCursorPoint
  };
}
