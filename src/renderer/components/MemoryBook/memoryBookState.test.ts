import { describe, expect, it } from "vitest";
import {
  advanceMemoryBookPage,
  createMemoryBookRouteState,
  formatMemoryDate,
  formatMemoryDateTime,
  getMemoryBookRequestPageSizes,
  getMemoryBookRestoreScrollTop,
  MEMORY_CHAPTER_META,
  MEMORY_PROVIDER_STATE_LABELS,
  memoryErrorMessage,
  retreatMemoryBookPage,
  resetMemoryBookPagination
} from "./memoryBookState";

describe("memory book route state", () => {
  it("formats source conversation timestamps with date and minute precision", () => {
    expect(formatMemoryDateTime("2026-07-14T10:05:00.000Z")).not.toBe("时间未知");
    expect(formatMemoryDateTime("invalid")).toBe("时间未知");
  });
  it("starts at a keyboard-openable cover with bounded first page", () => {
    expect(createMemoryBookRouteState()).toMatchObject({
      section: "cover",
      chapter: "all",
      displayMode: "book",
      cursors: [undefined],
      pageIndex: 0
    });
  });

  it("fills both paper pages without exceeding the five-record IPC limit", () => {
    expect(getMemoryBookRequestPageSizes("book", false)).toEqual([3, 3]);
    expect(getMemoryBookRequestPageSizes("book", true)).toEqual([3]);
    expect(getMemoryBookRequestPageSizes("list", false)).toEqual([5]);
  });

  it("provides user-friendly Chinese chapter descriptions and provider state labels", () => {
    expect(MEMORY_CHAPTER_META.preferences_habits.description).toBe("你的喜好、习惯与相处方式");
    expect(MEMORY_CHAPTER_META.important_events.description).toBe("共同经历、约定与重要时刻");
    expect(MEMORY_CHAPTER_META.relationships_goals.description).toBe("称呼、约定、在意的事与长期目标");
    expect(MEMORY_PROVIDER_STATE_LABELS.ready).toBe("正常");
    expect(MEMORY_PROVIDER_STATE_LABELS.disabled).toBe("未开启");
    expect(MEMORY_PROVIDER_STATE_LABELS.unavailable).toBe("暂不可用");
    expect(MEMORY_PROVIDER_STATE_LABELS["invalid-config"]).toBe("配置有误");
    expect(MEMORY_PROVIDER_STATE_LABELS["index-dirty"]).toBe("需更新搜索");
  });

  it("resets cursor history whenever filters change", () => {
    const initial = { ...createMemoryBookRouteState(), cursors: [undefined, "next"], pageIndex: 1 };
    expect(resetMemoryBookPagination(initial, { chapter: "important_events" })).toMatchObject({
      chapter: "important_events",
      cursors: [undefined],
      pageIndex: 0
    });
  });

  it("provides safe date and structured ledger error copy", () => {
    expect(formatMemoryDate("not-a-date")).toBe("时间未知");
    expect(memoryErrorMessage({ code: "ledger-corrupted", message: "backup available", retryable: false }))
      .toContain("没有覆盖原文件");
  });

  it("keeps bounded cursor history usable for more than 500 records", () => {
    let state = createMemoryBookRouteState();
    for (let page = 1; page <= 100; page += 1) {
      state = advanceMemoryBookPage(state, `cursor-${page}`);
    }
    expect(state.pageIndex).toBe(100);
    expect(state.cursors).toHaveLength(101);
    expect(state.cursors[100]).toBe("cursor-100");
  });

  it("uses the left page control to go back, then returns the first page to the contents", () => {
    const secondPage = {
      ...createMemoryBookRouteState(),
      section: "reading" as const,
      chapter: "preferences_habits" as const,
      cursors: [undefined, "next"],
      pageIndex: 1,
      scrollTop: 240
    };

    const firstPage = retreatMemoryBookPage(secondPage);
    expect(firstPage).toMatchObject({
      section: "reading",
      chapter: "preferences_habits",
      pageIndex: 0
    });

    expect(retreatMemoryBookPage(firstPage)).toMatchObject({
      section: "cover",
      chapter: "all",
      cursors: [undefined],
      pageIndex: 0,
      scrollTop: 0
    });
  });

  it("never restores a scrolled cover that can hide the return navigation", () => {
    const cover = { ...createMemoryBookRouteState(), scrollTop: 480 };
    expect(getMemoryBookRestoreScrollTop(cover)).toBe(0);
    expect(getMemoryBookRestoreScrollTop({ ...cover, section: "reading" })).toBe(480);
  });
});
