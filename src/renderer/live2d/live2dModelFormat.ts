// Keep format detection independent of either rendering SDK.
export function isCubism2ModelPath(modelPath: string): boolean {
  try {
    return new URL(modelPath, window.location.href).pathname.toLowerCase().endsWith("/model.json");
  } catch {
    return modelPath.toLowerCase().endsWith("model.json");
  }
}
