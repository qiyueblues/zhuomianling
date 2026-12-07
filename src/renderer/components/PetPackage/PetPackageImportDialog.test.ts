import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { toFriendlyStoreError } from "./OnlinePetStorePanel";

describe("pet package import dialog sequencing", () => {
  it("waits for real import progress before showing hash verification", async () => {
    const source = await readFile(new URL("./PetPackageImportDialog.tsx", import.meta.url), "utf8");
    const chooseStart = source.indexOf("const choosePackage = async");
    const beginImport = source.indexOf("petPackage.beginImport()", chooseStart);
    const chooseEnd = source.indexOf("const close = async", beginImport);
    const beforeSystemPickerReturns = source.slice(chooseStart, beginImport);
    const choosePackageBody = source.slice(chooseStart, chooseEnd);

    expect(chooseStart).toBeGreaterThan(-1);
    expect(beginImport).toBeGreaterThan(chooseStart);
    expect(beforeSystemPickerReturns).not.toContain('setStep("checking")');
    expect(beforeSystemPickerReturns).not.toContain("setShowChecking(true)");
    expect(choosePackageBody).not.toContain('setStep("checking")');
    expect(source).toContain('next.status === "running" && !checkingStartedRef.current');
    expect(source).toContain('setStep("checking")');
  });

  it("uses shared provider presets and requires a returned model before capability testing", async () => {
    const source = await readFile(new URL("./PetPackageImportDialog.tsx", import.meta.url), "utf8");

    expect(source).toContain("aiProviderOptions.map");
    expect(source).toContain('{ value: "custom", label: "自定义" }');
    expect(source).toContain("petPackage.listImportAiModels");
    expect(source).toContain("<PetPackageChoice searchable");
    expect(source).not.toContain("<select");
    expect(source).not.toContain("<datalist");
    expect(source).not.toContain("setProviderName(e.target.value)");
    expect(source).not.toContain("<span>服务名称</span>");
  });

  it("always releases the install loading state after commit", async () => {
    const source = await readFile(new URL("./PetPackageImportDialog.tsx", import.meta.url), "utf8");
    const commitStart = source.indexOf("const commit = async");
    const commitEnd = source.indexOf("const stageLabel", commitStart);
    const commitBody = source.slice(commitStart, commitEnd);

    expect(commitStart).toBeGreaterThan(-1);
    expect(commitBody).toContain("try {");
    expect(commitBody).toContain("catch (reason: unknown)");
    expect(commitBody).toContain("finally {");
    expect(commitBody).toContain("setBusy(false)");
    expect(source).toContain('if (next.status !== "running") setBusy(false);');
  });

  it("uses consumer-friendly copy and hides license notes in the online store panel", async () => {
    const dialogSource = await readFile(new URL("./PetPackageImportDialog.tsx", import.meta.url), "utf8");
    const storeSource = await readFile(new URL("./OnlinePetStorePanel.tsx", import.meta.url), "utf8");

    expect(dialogSource).not.toContain("OpenAI-compatible");
    expect(dialogSource).not.toContain("SHA-256");
    expect(storeSource).not.toContain("阿里云 OSS");
    expect(storeSource).not.toContain("管理员上传");
    expect(storeSource).not.toContain("item.licenseNote");
    expect(storeSource).not.toContain("item.author");

    expect(toFriendlyStoreError("在线桌宠库响应签名已过期或本机时间偏差过大。")).toContain("系统时间");
    expect(toFriendlyStoreError("桌宠包 SHA-256 校验失败，已丢弃文件。")).toContain("校验未通过");
    expect(toFriendlyStoreError("申请下载票据失败（HTTP 502）。")).toContain("检查网络");
    expect(toFriendlyStoreError("在线桌宠库暂时维护中。")).toBe("在线桌宠库暂时维护中。");
  });

  it("keeps online downloads running when closing the modal and decouples download from install", async () => {
    const dialogSource = await readFile(new URL("./PetPackageImportDialog.tsx", import.meta.url), "utf8");
    const storeSource = await readFile(new URL("./OnlinePetStorePanel.tsx", import.meta.url), "utf8");

    const closeStart = dialogSource.indexOf("const close = async");
    const closeEnd = dialogSource.indexOf("const installCachedPackage", closeStart);
    const closeBody = dialogSource.slice(closeStart, closeEnd);

    expect(closeBody).not.toContain("petStore.cancelDownload");
    expect(dialogSource).toContain("petStore.installCached");
    expect(dialogSource).toContain("petPackage.reuseImportAi");
    expect(storeSource).toContain("api.download({ slug: item.slug })");
    expect(storeSource).toContain("立即安装");
  });

  it("pins the import error banner above the scrollable body with a dismiss button", async () => {
    const dialogSource = await readFile(new URL("./PetPackageImportDialog.tsx", import.meta.url), "utf8");
    const alertIndex = dialogSource.indexOf('className="packageDialogAlertSlot" role="alert"');
    const bodyIndex = dialogSource.indexOf("petPackageBody hasFooter");

    expect(alertIndex).toBeGreaterThan(-1);
    expect(bodyIndex).toBeGreaterThan(alertIndex);
    expect(dialogSource).toContain('aria-label="关闭错误提示"');
    expect(dialogSource.indexOf('className="packageError"', bodyIndex)).toBe(-1);
  });
});
