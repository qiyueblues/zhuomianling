import { describe, expect, it } from "vitest";
import { stepPetDesktopScale } from "../../shared/validation/petUiSettings";
import { createWheelStepAccumulator } from "./wheelScale";

describe("stepPetDesktopScale", () => {
  it("steps cleanly in 2% wheel increments (and supports custom steps) within 70%-150%", () => {
    expect(stepPetDesktopScale(1, 1)).toBe(1.02);
    expect(stepPetDesktopScale(1.1, 1)).toBe(1.12);
    expect(stepPetDesktopScale(1.02, -1)).toBe(1);
    expect(stepPetDesktopScale(1, 1, 0.01)).toBe(1.01);
    expect(stepPetDesktopScale(0.7, -1)).toBe(0.7);
    expect(stepPetDesktopScale(1.5, 1)).toBe(1.5);
    expect(stepPetDesktopScale(1, 40)).toBe(1.5);
    expect(stepPetDesktopScale(1, -40)).toBe(0.7);
    expect(stepPetDesktopScale(1.2, 0)).toBe(1.2);
    expect(stepPetDesktopScale(1.2, Number.NaN)).toBe(1.2);
  });
});

describe("createWheelStepAccumulator", () => {
  it("maps discrete mouse wheel notches 1:1 to single enlarge/shrink steps", () => {
    const accumulator = createWheelStepAccumulator();

    expect(accumulator.consume({ deltaY: -100, timestampMs: 100 })).toBe(1);
    expect(accumulator.consume({ deltaY: 100, timestampMs: 200 })).toBe(-1);
    expect(accumulator.consume({ deltaY: -33.33, timestampMs: 300 })).toBe(1);
    expect(accumulator.consume({ deltaY: -3, deltaMode: 1, timestampMs: 400 })).toBe(1);
    expect(accumulator.consume({ deltaY: 1, deltaMode: 1, timestampMs: 500 })).toBe(-1);
    expect(accumulator.consume({ deltaY: -1, deltaMode: 2, timestampMs: 600 })).toBe(1);
  });

  it("caps coalesced high-speed mouse wheel events", () => {
    const accumulator = createWheelStepAccumulator();

    expect(accumulator.consume({ deltaY: -200, timestampMs: 100 })).toBe(2);
    expect(accumulator.consume({ deltaY: 600, timestampMs: 200 })).toBe(-3);
  });

  it("accumulates precision touchpad micro-deltas and resets on reversal or idle gap", () => {
    const accumulator = createWheelStepAccumulator();

    expect(accumulator.consume({ deltaY: -12, timestampMs: 100 })).toBe(0);
    expect(accumulator.consume({ deltaY: -12, timestampMs: 116 })).toBe(0);
    expect(accumulator.consume({ deltaY: -12, timestampMs: 132 })).toBe(0);
    expect(accumulator.consume({ deltaY: -12, timestampMs: 148 })).toBe(1);

    // Direction reversal discards previous partial progress.
    expect(accumulator.consume({ deltaY: -20, timestampMs: 164 })).toBe(0);
    expect(accumulator.consume({ deltaY: -20, timestampMs: 180 })).toBe(0);
    expect(accumulator.consume({ deltaY: 20, timestampMs: 196 })).toBe(0);
    expect(accumulator.consume({ deltaY: 20, timestampMs: 212 })).toBe(0);
    expect(accumulator.consume({ deltaY: 10, timestampMs: 228 })).toBe(-1);

    // Idle gap > 200ms resets stale partial progress.
    expect(accumulator.consume({ deltaY: -30, timestampMs: 300 })).toBe(0);
    expect(accumulator.consume({ deltaY: -20, timestampMs: 650 })).toBe(0);
    expect(accumulator.consume({ deltaY: -28, timestampMs: 670 })).toBe(1);
  });

  it("ignores horizontal wheel input unless explicitly enabled for horizontal sliders", () => {
    const accumulator = createWheelStepAccumulator();

    expect(accumulator.consume({ deltaX: 100, deltaY: 0, timestampMs: 100 })).toBe(0);
    expect(
      accumulator.consume({ deltaX: 100, deltaY: 0, allowHorizontal: true, timestampMs: 200 })
    ).toBe(1);
    expect(
      accumulator.consume({ deltaX: -100, deltaY: 0, allowHorizontal: true, timestampMs: 300 })
    ).toBe(-1);
  });
});
