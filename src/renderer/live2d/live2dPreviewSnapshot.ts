const defaultPreviewSnapshotWidth = 500;
const defaultPreviewSnapshotHeight = 560;
const minPreviewSnapshotDpr = 2;
const maxPreviewSnapshotDimension = 768;

export interface PreviewSnapshotSize {
  width: number;
  height: number;
}

export function computePreviewSnapshotSize(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio = 1
): PreviewSnapshotSize {
  const safeCssWidth =
    Number.isFinite(cssWidth) && cssWidth > 0 ? cssWidth : defaultPreviewSnapshotWidth / 2;
  const safeCssHeight =
    Number.isFinite(cssHeight) && cssHeight > 0 ? cssHeight : defaultPreviewSnapshotHeight / 2;
  const safeDpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const targetScale = Math.min(Math.max(safeDpr, minPreviewSnapshotDpr), minPreviewSnapshotDpr);

  let width = Math.max(1, Math.round(safeCssWidth * targetScale));
  let height = Math.max(1, Math.round(safeCssHeight * targetScale));
  const longestSide = Math.max(width, height);

  if (longestSide > maxPreviewSnapshotDimension) {
    const downscale = maxPreviewSnapshotDimension / longestSide;
    width = Math.max(1, Math.round(width * downscale));
    height = Math.max(1, Math.round(height * downscale));
  }

  return { width, height };
}

export function hasVisibleWebGLPixels(
  gl: Pick<WebGLRenderingContext, "readPixels" | "RGBA" | "UNSIGNED_BYTE">,
  width: number,
  height: number
): boolean {
  if (width <= 0 || height <= 0) {
    return false;
  }

  if (typeof gl.readPixels !== "function") {
    return true;
  }

  try {
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

    for (let index = 3; index < pixels.length; index += 4) {
      if (pixels[index] > 0) {
        return true;
      }
    }

    return false;
  } catch {
    return false;
  }
}

export function captureWebGLCanvasPng(
  canvas: Pick<HTMLCanvasElement, "width" | "height" | "toDataURL">,
  gl: Pick<WebGLRenderingContext, "readPixels" | "RGBA" | "UNSIGNED_BYTE">
): string | undefined {
  if (canvas.width <= 0 || canvas.height <= 0) {
    return undefined;
  }

  if (!hasVisibleWebGLPixels(gl, canvas.width, canvas.height)) {
    return undefined;
  }

  try {
    const dataUrl = canvas.toDataURL("image/png");
    return dataUrl.startsWith("data:image/png;base64,") ? dataUrl : undefined;
  } catch {
    return undefined;
  }
}
