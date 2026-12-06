import type { MemoryChapter, MemoryErrorDto, MemoryProviderState } from "../../../shared/types/memory";

export type MemoryBookDisplayMode = "book" | "list";
export type MemoryBookSection = "cover" | "reading";
export type MemoryBookChapterFilter = MemoryChapter | "all";

export interface MemoryBookRouteState {
  section: MemoryBookSection;
  chapter: MemoryBookChapterFilter;
  displayMode: MemoryBookDisplayMode;
  query: string;
  importantOnly: boolean;
  sort: "newest" | "oldest";
  fromTime: string;
  toTime: string;
  animationsEnabled: boolean;
  cursors: Array<string | undefined>;
  pageIndex: number;
  scrollTop: number;
}

export const MEMORY_CHAPTER_META = {
  about_you: { label: "关于你", shortLabel: "你", description: "你的身份、经历与日常背景" },
  preferences_habits: { label: "偏好与习惯", shortLabel: "习惯", description: "你的喜好、习惯与相处方式" },
  important_events: { label: "重要事件", shortLabel: "事件", description: "共同经历、约定与重要时刻" },
  relationships_goals: { label: "关系与目标", shortLabel: "目标", description: "称呼、约定、在意的事与长期目标" }
} as const satisfies Record<MemoryChapter, { label: string; shortLabel: string; description: string }>;

export const MEMORY_ORIGIN_LABELS = {
  automatic: "自动整理",
  manual: "手动记录",
  imported: "导入"
} as const;

export const MEMORY_PROVIDER_STATE_LABELS: Record<MemoryProviderState, string> = {
  disabled: "未开启",
  ready: "正常",
  unavailable: "暂不可用",
  "invalid-config": "配置有误",
  "index-dirty": "需更新搜索"
};

export function createMemoryBookRouteState(): MemoryBookRouteState {
  return {
    section: "cover",
    chapter: "all",
    displayMode: "book",
    query: "",
    importantOnly: false,
    sort: "newest",
    fromTime: "",
    toTime: "",
    animationsEnabled: true,
    cursors: [undefined],
    pageIndex: 0,
    scrollTop: 0
  };
}

export function resetMemoryBookPagination(
  state: MemoryBookRouteState,
  patch: Partial<MemoryBookRouteState>
): MemoryBookRouteState {
  return { ...state, ...patch, cursors: [undefined], pageIndex: 0 };
}

export function advanceMemoryBookPage(
  state: MemoryBookRouteState,
  nextCursor: string | undefined
): MemoryBookRouteState {
  if (!nextCursor) return state;
  const cursors = state.cursors.slice(0, state.pageIndex + 1);
  cursors.push(nextCursor);
  return { ...state, cursors, pageIndex: state.pageIndex + 1 };
}

export function retreatMemoryBookPage(state: MemoryBookRouteState): MemoryBookRouteState {
  if (state.pageIndex > 0) {
    return { ...state, pageIndex: state.pageIndex - 1 };
  }

  return resetMemoryBookPagination(state, {
    section: "cover",
    chapter: "all",
    scrollTop: 0
  });
}

export function getMemoryBookRestoreScrollTop(state: MemoryBookRouteState): number {
  return state.section === "reading" ? Math.max(0, state.scrollTop) : 0;
}

export function getMemoryBookRequestPageSizes(
  displayMode: MemoryBookDisplayMode,
  singlePage: boolean
): number[] {
  if (displayMode === "list") return [5];
  return singlePage ? [3] : [3, 3];
}

export function formatMemoryDate(value: string | undefined): string {
  if (!value) return "时间未知";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "时间未知";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "short",
    day: "numeric"
  }).format(date);
}

export function formatMemoryDateTime(value: string | undefined): string {
  if (!value) return "时间未知";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "时间未知";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(date);
}

export function memoryErrorMessage(error: MemoryErrorDto): string {
  const prefix: Partial<Record<MemoryErrorDto["code"], string>> = {
    "ledger-corrupted": "记忆文件已损坏，没有覆盖原文件。",
    "index-dirty": "搜索索引需要更新，现有记忆仍可正常查看。",
    "invalid-config": "自动整理服务尚未配置好。",
    unavailable: "记忆服务暂不可用，已保存的记忆仍在本地。",
    "storage-unavailable": "本机记忆存储暂时无法访问。",
    conflict: "这条记忆刚刚更新过，请刷新后重试。"
  };
  return `${prefix[error.code] ?? "记忆操作失败。"}${error.message ? ` ${error.message}` : ""}`;
}
