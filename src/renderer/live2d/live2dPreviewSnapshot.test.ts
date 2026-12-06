import { describe, expect, it, vi } from "vitest";
import {
  captureWebGLCanvasPng,
  computePreviewSnapshotSize,
  hasVisibleWebGLPixels
} from "./live2dPreviewSnapshot";

describe("Live2D neutral preview snapshot helpers", () => {
  it("computes at least 2x preview dimensions while capping the longest edge", () => {
    expect(computePreviewSnapshotSize(250, 276, 1)).toEqual({ width: 500, height: 552 });
    expect(computePreviewSnapshotSize(250, 276, 2)).toEqual({ width: 500, height: 552 });
    expect(computePreviewSnapshotSize(500, 600, 2)).toEqual({ width: 640, height: 768 });
    expect(computePreviewSnapshotSize(0, -10, Number.NaN)).toEqual({ width: 500, height: 560 });
  });

  it("rejects completely transparent WebGL frames and accepts visible pixels", () => {
    const emptyGl = {
      RGBA: 0x1908 as const,
      UNSIGNED_BYTE: 0x1401 as const,
      readPixels: vi.fn((_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, out: Uint8Array) => {
        out.fill(0);
      })
    };

    expect(hasVisibleWebGLPixels(emptyGl, 4, 4)).toBe(false);

    const visibleGl = {
      RGBA: 0x1908 as const,
      UNSIGNED_BYTE: 0x1401 as const,
      readPixels: vi.fn((_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, out: Uint8Array) => {
        out.fill(0);
        out[7] = 255;
      })
    };

    expect(hasVisibleWebGLPixels(visibleGl, 4, 4)).toBe(true);

    const canvas = {
      width: 4,
      height: 4,
      toDataURL: vi.fn(() => "data:image/png;base64,abc123")
    };

    expect(captureWebGLCanvasPng(canvas, emptyGl)).toBeUndefined();
    expect(canvas.toDataURL).not.toHaveBeenCalled();

    expect(captureWebGLCanvasPng(canvas, visibleGl)).toBe("data:image/png;base64,abc123");
    expect(canvas.toDataURL).toHaveBeenCalledWith("image/png");
  });
});
