import { describe, expect, it } from "vitest";
import {
  isPointInsideInteractiveRegion,
  isPointInsidePaddedRect,
  modelHitLeaveHysteresisPx,
  modelHitPaddingPx
} from "./useWindowInteractiveRegion";

describe("useWindowInteractiveRegion hit-testing", () => {
  const modelBounds = { left: 100, top: 200, width: 200, height: 300 };

  it("lets empty transparent areas pass through and activates on padded model bounds", () => {
    expect(
      isPointInsideInteractiveRegion({
        point: { x: 20, y: 20 },
        viewportWidth: 570,
        viewportHeight: 720,
        modelBounds,
        fallbackModelRects: [],
        overlayRects: [],
        radialMenuOpen: false,
        pointerDown: false,
        wheelSessionLocked: false,
        wasInteractive: false
      })
    ).toBe(false);

    expect(
      isPointInsideInteractiveRegion({
        point: { x: 100 - modelHitPaddingPx, y: 250 },
        viewportWidth: 570,
        viewportHeight: 720,
        modelBounds,
        fallbackModelRects: [],
        overlayRects: [],
        radialMenuOpen: false,
        pointerDown: false,
        wheelSessionLocked: false,
        wasInteractive: false
      })
    ).toBe(true);
  });

  it("applies leave hysteresis around model bounds to avoid boundary chatter", () => {
    const hysteresisPoint = {
      x: 100 - modelHitPaddingPx - modelHitLeaveHysteresisPx + 1,
      y: 250
    };

    expect(
      isPointInsideInteractiveRegion({
        point: hysteresisPoint,
        viewportWidth: 570,
        viewportHeight: 720,
        modelBounds,
        fallbackModelRects: [],
        overlayRects: [],
        radialMenuOpen: false,
        pointerDown: false,
        wheelSessionLocked: false,
        wasInteractive: false
      })
    ).toBe(false);

    expect(
      isPointInsideInteractiveRegion({
        point: hysteresisPoint,
        viewportWidth: 570,
        viewportHeight: 720,
        modelBounds,
        fallbackModelRects: [],
        overlayRects: [],
        radialMenuOpen: false,
        pointerDown: false,
        wheelSessionLocked: false,
        wasInteractive: true
      })
    ).toBe(true);
  });

  it("stays interactive over overlays, during drag, radial menu, or stationary wheel session", () => {
    const overlayRect = { left: 320, top: 480, width: 220, height: 210 };

    expect(
      isPointInsideInteractiveRegion({
        point: { x: 400, y: 560 },
        viewportWidth: 570,
        viewportHeight: 720,
        modelBounds,
        fallbackModelRects: [],
        overlayRects: [overlayRect],
        radialMenuOpen: false,
        pointerDown: false,
        wheelSessionLocked: false,
        wasInteractive: false
      })
    ).toBe(true);

    for (const override of [
      { pointerDown: true },
      { radialMenuOpen: true },
      { wheelSessionLocked: true }
    ]) {
      expect(
        isPointInsideInteractiveRegion({
          point: { x: 10, y: 10 },
          viewportWidth: 570,
          viewportHeight: 720,
          modelBounds,
          fallbackModelRects: [],
          overlayRects: [],
          radialMenuOpen: false,
          pointerDown: false,
          wheelSessionLocked: false,
          wasInteractive: false,
          ...override
        })
      ).toBe(true);
    }
  });

  it("falls back to loader/error/host rects before model bounds exist and rejects out-of-viewport points", () => {
    expect(
      isPointInsideInteractiveRegion({
        point: { x: 150, y: 300 },
        viewportWidth: 570,
        viewportHeight: 720,
        modelBounds: undefined,
        fallbackModelRects: [{ left: 120, top: 260, width: 80, height: 80 }],
        overlayRects: [],
        radialMenuOpen: false,
        pointerDown: false,
        wheelSessionLocked: false,
        wasInteractive: false
      })
    ).toBe(true);

    expect(
      isPointInsideInteractiveRegion({
        point: { x: -5, y: 300 },
        viewportWidth: 570,
        viewportHeight: 720,
        modelBounds,
        fallbackModelRects: [],
        overlayRects: [],
        radialMenuOpen: false,
        pointerDown: false,
        wheelSessionLocked: false,
        wasInteractive: false
      })
    ).toBe(false);

    expect(
      isPointInsidePaddedRect({ x: 0, y: 0 }, { left: 0, top: 0, width: 0, height: 10 }, 12)
    ).toBe(false);
  });
});
