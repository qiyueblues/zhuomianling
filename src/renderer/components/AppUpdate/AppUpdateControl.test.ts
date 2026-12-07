import { describe, expect, it } from "vitest";
import type { AppUpdateState } from "../../../shared/types/appUpdate";
import { getAppUpdateTriggerView } from "./AppUpdateControl";

function createState(patch: Partial<AppUpdateState> = {}): AppUpdateState {
  return {
    mode: "installer",
    phase: "idle",
    currentVersion: "1.6.2",
    prompt: false,
    ...patch
  };
}

describe("getAppUpdateTriggerView", () => {
  it("shows no badge when idle or checking without a known update", () => {
    expect(getAppUpdateTriggerView(undefined)).toEqual({
      isBusyPill: false,
      isChecking: false,
      label: "检查更新",
      shouldRecheckOnOpen: true
    });
    expect(getAppUpdateTriggerView(createState({ phase: "checking" }))).toEqual({
      isBusyPill: false,
      isChecking: true,
      label: "正在检查更新…",
      shouldRecheckOnOpen: false
    });
  });

  it("shows a prominent exclamation badge when a new version is available", () => {
    expect(getAppUpdateTriggerView(createState({
      phase: "available",
      latestVersion: "1.6.3"
    }))).toEqual({
      isBusyPill: false,
      isChecking: false,
      badgeTone: "available",
      label: "发现新版本 1.6.3，点击查看更新",
      shouldRecheckOnOpen: false
    });
  });

  it("softens the badge when the user chose to ignore the current latest version", () => {
    expect(getAppUpdateTriggerView(createState({
      phase: "available",
      latestVersion: "1.6.3",
      ignoredVersion: "1.6.3"
    }))).toEqual({
      isBusyPill: false,
      isChecking: false,
      badgeTone: "muted",
      label: "发现新版本 1.6.3（已忽略弹窗提醒）",
      shouldRecheckOnOpen: false
    });
  });

  it("elevates trigger badge and tooltip for recommended and critical releases even if ignoredVersion matches", () => {
    expect(getAppUpdateTriggerView(createState({
      phase: "available",
      latestVersion: "1.6.3",
      ignoredVersion: "1.6.3",
      urgency: "recommended"
    }))).toEqual({
      isBusyPill: false,
      isChecking: false,
      badgeTone: "available",
      label: "强烈建议更新至 1.6.3，点击查看更新",
      shouldRecheckOnOpen: false
    });
    expect(getAppUpdateTriggerView(createState({
      phase: "available",
      latestVersion: "1.6.4",
      ignoredVersion: "1.6.4",
      urgency: "critical"
    }))).toEqual({
      isBusyPill: false,
      isChecking: false,
      badgeTone: "critical",
      label: "重要更新 1.6.4，请尽快查看并升级",
      shouldRecheckOnOpen: false
    });
  });

  it("keeps an attention badge when downloaded or failed after detecting a new version", () => {
    expect(getAppUpdateTriggerView(createState({
      phase: "downloaded",
      latestVersion: "1.6.3"
    }))).toEqual({
      isBusyPill: false,
      isChecking: false,
      badgeTone: "attention",
      label: "新版本 1.6.3 已下载，点击重试安装",
      shouldRecheckOnOpen: false
    });
    expect(getAppUpdateTriggerView(createState({
      phase: "error",
      latestVersion: "1.6.3"
    }))).toEqual({
      isBusyPill: false,
      isChecking: false,
      badgeTone: "attention",
      label: "新版本 1.6.3 更新未完成，点击重试",
      shouldRecheckOnOpen: false
    });
    expect(getAppUpdateTriggerView(createState({
      phase: "error"
    })).badgeTone).toBeUndefined();
    expect(getAppUpdateTriggerView(createState({
      phase: "error"
    })).shouldRecheckOnOpen).toBe(true);
  });

  it("switches to a compact status pill while downloading or installing", () => {
    expect(getAppUpdateTriggerView(createState({
      phase: "downloading",
      latestVersion: "1.6.3",
      progress: { percent: 42.8, transferred: 10, total: 24, bytesPerSecond: 2 }
    }))).toEqual({
      isBusyPill: true,
      isChecking: false,
      label: "下载中 42%",
      shouldRecheckOnOpen: false
    });
    expect(getAppUpdateTriggerView(createState({
      phase: "installing",
      latestVersion: "1.6.3"
    }))).toEqual({
      isBusyPill: true,
      isChecking: false,
      label: "正在安装",
      shouldRecheckOnOpen: false
    });
  });
});
