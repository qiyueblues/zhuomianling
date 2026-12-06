import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("memory book page controls", () => {
  it("keeps the page-turn hit target stationary under the shared button active style", async () => {
    const [sharedTheme, memoryBookStyles] = await Promise.all([
      readFile(new URL("../../styles/themes/60-glass.css", import.meta.url), "utf8"),
      readFile(new URL("../../styles/surfaces/75-memory-book.css", import.meta.url), "utf8")
    ]);

    expect(sharedTheme).toContain("button:active:not(:disabled)");
    expect(sharedTheme).toContain("transform: translateY(1px)");
    expect(memoryBookStyles).toContain("top: calc(50% - 22px)");
    expect(memoryBookStyles).toContain(
      ".memoryPageTurnButton:active:not(:disabled) { transform: none; }"
    );
  });

  it("preserves true 3D book-opening geometry for the onboarding hardcover without flattening ancestors", async () => {
    const [memoryBookSource, memoryBookStyles] = await Promise.all([
      readFile(new URL("./MemoryBook.tsx", import.meta.url), "utf8"),
      readFile(new URL("../../styles/surfaces/75-memory-book.css", import.meta.url), "utf8")
    ]);

    expect(memoryBookSource).toContain("memoryOnboardingStage");
    expect(memoryBookSource).toContain("memoryOnboardingCoverLeaf");
    expect(memoryBookSource).toContain("memoryOnboardingTurnSheet");
    expect(memoryBookSource).toContain("memoryBookBackdrop");
    expect(memoryBookSource).toContain("memoryBookLightBloom");
    expect(memoryBookSource).toContain("memoryBookSeamGlow");
    expect(memoryBookSource).toContain("memoryBookSparks");
    expect(memoryBookSource).toContain('phase === "loading"');
    expect(memoryBookSource).toContain('curtainPhase !== "done"');
    expect(memoryBookSource).toContain('setCurtainPhase("opening")');

    const dialogBlocks = [...memoryBookStyles.matchAll(/\.memoryOnboardingDialog\s*\{[^}]*\}/g)].map((m) => m[0]).join("\n");
    const leafBlocks = [...memoryBookStyles.matchAll(/\.memoryOnboardingCoverLeaf\s*\{[^}]*\}/g)].map((m) => m[0]).join("\n");
    expect(dialogBlocks).toContain("transform-style: preserve-3d;");
    expect(dialogBlocks).not.toContain("isolation: isolate");
    expect(dialogBlocks).not.toContain("overflow:");
    expect(leafBlocks).toContain("transform-style: preserve-3d;");
    expect(leafBlocks).toContain("transform-origin: left center;");
    expect(memoryBookStyles).toContain("@media (prefers-reduced-motion: no-preference)");
    expect(memoryBookStyles).toContain("@keyframes memoryOnboardingBookSpread");
    expect(memoryBookStyles).toContain("@keyframes memoryOnboardingSheetTurn");
  });
});
