import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bot, CheckCircle2, CloudDownload, Eye, EyeOff, FolderOpen, LoaderCircle, RefreshCw, ShieldCheck, Store, Volume2, X, XCircle } from "lucide-react";
import { aiProviderOptions, findAiProviderByBaseUrl, type AiModelOption, type AiProviderSelectId } from "../../../shared/types/ai";
import type { PetDefinition } from "../../../shared/types/pet";
import type { PetPackageImportBeginResult, PetPackageProgress } from "../../../shared/types/petPackage";
import { PetPackageChoice } from "./PetPackageChoice";

const OnlinePetStorePanel = lazy(async () => {
  await import("../../styles/surfaces/86-pet-store.css");
  const module = await import("./OnlinePetStorePanel");
  return { default: module.OnlinePetStorePanel };
});

type Step = "select" | "checking" | "ai" | "voice" | "confirm" | "done";
type SourceTab = "online" | "local";

function formatBytes(value = 0): string {
  if (value < 1024) return `${value} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let amount = value;
  let index = -1;
  do { amount /= 1024; index += 1; } while (amount >= 1024 && index < units.length - 1);
  return `${amount.toFixed(amount >= 100 ? 0 : 1)} ${units[index]}`;
}

export function PetPackageImportDialog({ onClose, onImported }: { onClose: () => void; onImported: (pet: PetDefinition) => void }): JSX.Element {
  const [inspection, setInspection] = useState<PetPackageImportBeginResult>();
  const [step, setStep] = useState<Step>("select");
  const [sourceTab, setSourceTab] = useState<SourceTab>("online");
  const [storeDownloading, setStoreDownloading] = useState(false);
  const storeOperationIdRef = useRef<string | undefined>();
  const [showChecking, setShowChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [progress, setProgress] = useState<PetPackageProgress>();
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [models, setModels] = useState<AiModelOption[]>([]);
  const [providerName, setProviderName] = useState("OpenAI Compatible");
  const [modelsLoading, setModelsLoading] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [aiReady, setAiReady] = useState(false);
  const [voiceRoot, setVoiceRoot] = useState("");
  const [voiceReady, setVoiceReady] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const selectingRef = useRef(false);
  const checkingStartedRef = useRef(false);
  const checkingTimerRef = useRef<number>();

  const orderedSteps = useMemo(() => [
    "checking" as const,
    ...(inspection?.requirements?.ai ? ["ai" as const] : []),
    ...(inspection?.requirements?.gptSoVits ? ["voice" as const] : []),
    "confirm" as const
  ], [inspection?.requirements]);
  const stepIndex = Math.max(0, orderedSteps.indexOf(step as never));
  const selectedProviderId = useMemo<AiProviderSelectId>(() => findAiProviderByBaseUrl(baseUrl)?.id ?? "custom", [baseUrl]);

  useEffect(() => {
    dialogRef.current?.focus();
    const unsubscribe = window.desktopPet?.petPackage.onProgress((next) => {
      if (next.kind !== "import") return;
      setProgress(next);
      if (next.status !== "running") setBusy(false);
      if (selectingRef.current && next.status === "running" && !checkingStartedRef.current) {
        checkingStartedRef.current = true;
        setStep("checking");
        checkingTimerRef.current = window.setTimeout(() => setShowChecking(true), 300);
      }
    });
    return () => {
      if (checkingTimerRef.current !== undefined) window.clearTimeout(checkingTimerRef.current);
      unsubscribe?.();
    };
  }, []);

  const choosePackage = async (): Promise<void> => {
    if (selectingRef.current) return;
    selectingRef.current = true;
    checkingStartedRef.current = false;
    setInspection(undefined);
    setProgress(undefined);
    setError(undefined);
    setShowChecking(false);
    setBusy(true);
    try {
      const result = await window.desktopPet?.petPackage.beginImport();
      if (!result) throw new Error("桌宠包导入服务不可用。");
      if (!result.ok) {
        setStep("select");
        if (!result.canceled) setError(result.message);
        return;
      }
      setInspection(result);
      const next: Step = result.requirements?.ai ? "ai" : result.requirements?.gptSoVits ? "voice" : "confirm";
      setStep(next);
    } catch (reason: unknown) {
      setStep("select");
      setError(reason instanceof Error ? reason.message : "桌宠包检查失败。");
    } finally {
      if (checkingTimerRef.current !== undefined) window.clearTimeout(checkingTimerRef.current);
      checkingTimerRef.current = undefined;
      selectingRef.current = false;
      setBusy(false);
    }
  };

  const close = async (): Promise<void> => {
    if (busy && step === "confirm") return;
    const sessionId = inspection?.sessionId;
    setApiKey("");
    if (storeDownloading) {
      await window.desktopPet?.petStore.cancelDownload({ operationId: storeOperationIdRef.current }).catch(() => undefined);
    }
    await window.desktopPet?.petPackage.cancelImport({ sessionId, operationId: progress?.operationId }).catch(() => undefined);
    onClose();
  };

  const handleStoreDownloadingChange = useCallback((downloading: boolean, operationId?: string): void => {
    setStoreDownloading(downloading);
    storeOperationIdRef.current = downloading ? operationId : undefined;
  }, []);

  const handleOnlineImportReady = useCallback((result: PetPackageImportBeginResult): void => {
    if (!result.ok) {
      if (!result.canceled) setError(result.message);
      return;
    }
    setError(undefined);
    setInspection(result);
    const next: Step = result.requirements?.ai ? "ai" : result.requirements?.gptSoVits ? "voice" : "confirm";
    setStep(next);
  }, []);

  useEffect(() => {
    const keydown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !(busy && step === "confirm")) { event.preventDefault(); void close(); }
      if (event.key === "Tab" && dialogRef.current) {
        const items = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])')];
        if (!items.length) return;
        const first = items[0]; const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", keydown);
    return () => document.removeEventListener("keydown", keydown);
  });

  const testAi = async (): Promise<void> => {
    if (!inspection?.sessionId) return;
    setBusy(true); setError(undefined); setAiReady(false);
    try {
      const result = await window.desktopPet?.petPackage.testImportAi({ sessionId: inspection.sessionId, draft: { baseUrl, apiKey, model } });
      setAiReady(Boolean(result?.ok));
      if (!result?.ok) setError(result?.message ?? "AI 检测失败。");
    } finally { setBusy(false); }
  };

  const resetModelSelection = (): void => {
    setModels([]);
    setModel("");
    setProviderName("OpenAI Compatible");
    setAiReady(false);
  };

  const updateProvider = (providerId: AiProviderSelectId): void => {
    resetModelSelection();
    if (providerId === "custom") {
      setBaseUrl("");
      return;
    }
    const provider = aiProviderOptions.find((option) => option.id === providerId);
    if (provider) {
      setBaseUrl(provider.baseUrl);
      setProviderName(provider.name);
    }
  };

  const loadModels = async (): Promise<void> => {
    if (!inspection?.sessionId || !baseUrl.trim() || !apiKey.trim()) return;
    setModelsLoading(true);
    setBusy(true);
    setError(undefined);
    setModels([]);
    setModel("");
    setAiReady(false);
    try {
      const result = await window.desktopPet?.petPackage.listImportAiModels({ sessionId: inspection.sessionId, baseUrl, apiKey });
      if (!result) throw new Error("模型列表服务不可用。");
      setProviderName(result.providerName);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      if (!result.models.length) {
        setError("服务连接成功，但没有返回可用模型。");
        return;
      }
      setModels(result.models);
      if (result.models.length === 1) setModel(result.models[0].id);
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "获取模型列表失败。");
    } finally {
      setModelsLoading(false);
      setBusy(false);
    }
  };

  const pickVoiceRoot = async (): Promise<void> => {
    const result = await window.desktopPet?.petPackage.pickGptSoVitsRoot();
    if (result?.ok && result.directoryPath) { setVoiceRoot(result.directoryPath); setVoiceReady(false); setError(undefined); }
  };

  const testVoice = async (): Promise<void> => {
    if (!inspection?.sessionId || !voiceRoot) return;
    setBusy(true); setError(undefined); setVoiceReady(false);
    try {
      const result = await window.desktopPet?.petPackage.testImportVoice({ sessionId: inspection.sessionId, gptSoVitsRootPath: voiceRoot });
      setVoiceReady(Boolean(result?.ok));
      if (!result?.ok) setError(result?.message ?? "GPT-SoVITS 检测失败。");
    } finally { setBusy(false); }
  };

  const nextFromAi = (): void => setStep(inspection?.requirements?.gptSoVits ? "voice" : "confirm");
  const commit = async (): Promise<void> => {
    if (!inspection?.sessionId) return;
    setBusy(true); setError(undefined);
    try {
      const result = await window.desktopPet?.petPackage.commitImport({ sessionId: inspection.sessionId });
      if (result?.ok && result.pet) { setStep("done"); setApiKey(""); onImported(result.pet); return; }
      setError(result?.message ?? "安装失败。");
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "安装失败。");
    } finally {
      setBusy(false);
    }
  };

  const stageLabel: Record<string, string> = { inspect: "正在读取桌宠信息…", extract: "正在准备桌宠资源…", validate: "正在检查形象与语音资源…", "test-ai": "正在测试 AI 连接…", "test-voice": "正在测试语音合成…", commit: "正在安装桌宠，请稍候…" };
  const dialogClassName = inspection?.ok
    ? "petPackageDialog"
    : step === "select"
      ? "petPackageDialog onlineStore"
      : "petPackageDialog compact";
  const showFooter = step !== "select" && step !== "checking";
  return (
    <div className="petPackageOverlay" role="presentation">
      <div className={dialogClassName} role="dialog" aria-modal="true" aria-labelledby="pet-package-import-title" tabIndex={-1} ref={dialogRef}>
        <header>
          <span className="petPackageDialogIcon" aria-hidden="true"><Store size={20} /></span>
          <div className="petPackageDialogTitle">
            <h2 id="pet-package-import-title">获取桌宠</h2>
            <p>{inspection?.petName ?? (step === "select" ? (sourceTab === "online" ? "从在线桌宠库挑选下载，或导入本地桌宠文件" : "选择电脑里的桌宠文件进行安装") : "准备安装新桌宠")}</p>
          </div>
          <button className="iconButton" type="button" aria-label="关闭获取桌宠窗口" disabled={busy && step === "confirm"} onClick={() => void close()}>
            <X size={17} />
          </button>
        </header>
        {inspection?.ok ? (
          <ol className="petPackageSteps" aria-label="导入步骤">
            {orderedSteps.map((item, index) => (
              <li key={item} className={index < stepIndex ? "done" : index === stepIndex ? "active" : ""}>
                <span>{index < stepIndex ? "✓" : index + 1}</span>
                {item === "checking" ? "安全检查" : item === "ai" ? "AI 聊天" : item === "voice" ? "角色语音" : "确认安装"}
              </li>
            ))}
          </ol>
        ) : null}
        <div className={showFooter ? "petPackageBody hasFooter" : "petPackageBody"}>
          {step === "select" ? (
            <>
              <div className="packageSourceTabs" role="tablist" aria-label="获取方式">
                <button
                  type="button"
                  role="tab"
                  aria-selected={sourceTab === "online"}
                  className={`packageSourceTab${sourceTab === "online" ? " active" : ""}`}
                  disabled={busy || storeDownloading}
                  onClick={() => { setError(undefined); setSourceTab("online"); }}
                >
                  <CloudDownload size={16} />
                  在线桌宠库
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sourceTab === "local"}
                  className={`packageSourceTab${sourceTab === "local" ? " active" : ""}`}
                  disabled={busy || storeDownloading}
                  onClick={() => { setError(undefined); setSourceTab("local"); }}
                >
                  <FolderOpen size={16} />
                  本地导入
                </button>
              </div>
              {sourceTab === "online" ? (
                <Suspense fallback={<div className="packageCenteredStatus"><LoaderCircle className="spin" size={28} /><h3>正在载入在线桌宠库</h3><p>马上就好…</p></div>}>
                  <OnlinePetStorePanel
                    disabled={busy}
                    onDownloadedImportReady={handleOnlineImportReady}
                    onDownloadingChange={handleStoreDownloadingChange}
                  />
                </Suspense>
              ) : (
                <section className="packageImportIntro">
                  <div className="packageLocalDropCard">
                    <span className="packageLocalIconHalo"><FolderOpen size={24} /></span>
                    <h3>选择本地桌宠文件</h3>
                    <p>支持 <strong>.zmling</strong> 格式，导入前会自动检查文件完整与安全</p>
                    <button type="button" className="primaryAction" disabled={busy} onClick={() => void choosePackage()}>
                      <FolderOpen size={16} />
                      选择 .zmling 文件
                    </button>
                  </div>
                  <p className="packageLocalHint">
                    <ShieldCheck size={14} />
                    <span>仅导入桌宠本体，不会包含原作者的聊天记忆或账号密钥</span>
                  </p>
                </section>
              )}
            </>
          ) : null}
          {step === "checking" ? (
            showChecking ? (
              <div className="packageCenteredStatus">
                <LoaderCircle className="spin" size={30} />
                <h3>正在检查桌宠文件</h3>
                <p>正在核对文件完整性与资源安全，请稍候…</p>
              </div>
            ) : (
              <div className="packageQuietPlaceholder" />
            )
          ) : null}
          {step === "ai" ? (
            <section className="packageStepSection packageStepAi">
              <span className="packageSectionTitle"><Bot size={18} aria-hidden="true" /><h3>配置 AI 聊天</h3></span>
              <p>这只桌宠支持 AI 聊天，需要连接你自己的 AI 服务。填写的密钥只会加密保存在你的电脑本地。</p>
              <div className="packageChoiceField">
                <span>服务商</span>
                <PetPackageChoice
                  ariaLabel="AI 服务商"
                  value={selectedProviderId}
                  disabled={busy}
                  options={[...aiProviderOptions.map((provider) => ({ value: provider.id, label: provider.name })), { value: "custom", label: "自定义" }]}
                  onChange={(value) => updateProvider(value as AiProviderSelectId)}
                />
              </div>
              <label>
                <span>接口地址 (Base URL)</span>
                <input type="url" value={baseUrl} onChange={(e) => { setBaseUrl(e.target.value); resetModelSelection(); }} placeholder="https://api.example.com/v1" />
              </label>
              <label>
                <span>密钥 (API Key)</span>
                <span className="packageSecret">
                  <input type={showSecret ? "text" : "password"} value={apiKey} onChange={(e) => { setApiKey(e.target.value); resetModelSelection(); }} />
                  <button type="button" aria-label={showSecret ? "隐藏密钥" : "显示密钥"} onClick={() => setShowSecret((value) => !value)}>
                    {showSecret ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </span>
              </label>
              <button type="button" className="secondaryAction packageStepAction" disabled={busy || !baseUrl.trim() || !apiKey.trim()} onClick={() => void loadModels()}>
                {modelsLoading ? <LoaderCircle className="spin" size={15} /> : <RefreshCw size={15} />}
                {modelsLoading ? "正在获取模型…" : models.length ? "重新获取模型" : "获取可用模型"}
              </button>
              <div className="packageChoiceField">
                <span>选择模型</span>
                <PetPackageChoice searchable ariaLabel="AI 模型" value={model} disabled={!models.length || busy} options={models.map((option) => ({ value: option.id, label: option.name || option.id }))} placeholder={models.length ? "输入关键词搜索或从列表选择" : "请先点击上方获取可用模型"} onChange={(value) => { setModel(value); setAiReady(false); }} />
                {models.length ? <small className="packageModelCount" role="status">{providerName} · 已找到 {models.length} 个可用模型</small> : null}
              </div>
              <button type="button" className={`secondaryAction packageStepAction${aiReady ? " ready" : ""}`} disabled={busy || !model || !models.some((option) => option.id === model)} onClick={() => void testAi()}>
                {busy && !modelsLoading ? <LoaderCircle className="spin" size={15} /> : aiReady ? <CheckCircle2 size={15} /> : <Bot size={15} />}
                {aiReady ? "连接成功" : "测试连接"}
              </button>
            </section>
          ) : null}
          {step === "voice" ? (
            <section className="packageStepSection">
              <span className="packageSectionTitle"><Volume2 size={18} aria-hidden="true" /><h3>配置角色语音</h3></span>
              <p>这只桌宠自带了声音包，请选择你电脑里的 GPT-SoVITS 文件夹，桌面灵会自动检测语音环境是否可用。</p>
              <label>
                <span>GPT-SoVITS 文件夹</span>
                <span className="packagePicker">
                  <input readOnly value={voiceRoot} placeholder="请选择 GPT-SoVITS 完整文件夹" />
                  <button type="button" className="secondaryAction" onClick={() => void pickVoiceRoot()}>
                    <FolderOpen size={15} />
                    选择
                  </button>
                </span>
              </label>
              <button type="button" className={`secondaryAction packageStepAction${voiceReady ? " ready" : ""}`} disabled={busy || !voiceRoot} onClick={() => void testVoice()}>
                {busy ? <LoaderCircle className="spin" size={15} /> : voiceReady ? <CheckCircle2 size={15} /> : <Volume2 size={15} />}
                {voiceReady ? "语音环境已就绪" : "检测语音环境"}
              </button>
            </section>
          ) : null}
          {step === "confirm" ? (
            <section className="packageStepSection">
              <span className="packageSectionTitle"><CheckCircle2 size={18} aria-hidden="true" /><h3>确认安装桌宠</h3></span>
              {inspection?.avatarDataUrl ? <img className="packageAvatar" src={inspection.avatarDataUrl} alt="桌宠头像预览" /> : null}
              <dl className="packageSummary">
                <div><dt>桌宠名称</dt><dd>{inspection?.petName}</dd></div>
                <div><dt>形象模型</dt><dd>已就绪</dd></div>
                <div><dt>AI 聊天</dt><dd>{inspection?.requirements?.ai ? "已连通" : "暂不需要"}</dd></div>
                <div><dt>角色语音</dt><dd>{inspection?.requirements?.gptSoVits ? "已就绪" : "暂不需要"}</dd></div>
              </dl>
              <p className="packagePrivacyNote">
                <ShieldCheck size={15} aria-hidden="true" />
                <span>隐私保护：不会导入原作者的聊天记忆、语音识别密钥或任何 AI 密钥。</span>
              </p>
            </section>
          ) : null}
          {step === "done" ? (
            <div className="packageCenteredStatus success">
              <CheckCircle2 size={34} />
              <h3>安装完成</h3>
              <p>新桌宠已经加入主页列表，现在就可以唤醒它了。</p>
            </div>
          ) : null}
          {progress && progress.status === "running" && (step === "checking" || busy) ? (
            <div className="packageProgress" role="status">
              <div>
                <strong>{stageLabel[progress.stage] ?? "正在处理"}</strong>
                {progress.percent !== undefined ? <span>{Math.round(progress.percent * 100)}%</span> : <LoaderCircle className="spin" size={16} />}
              </div>
              {progress.percent !== undefined ? <progress max={1} value={progress.percent} /> : null}
              {progress.totalBytes > 0 ? <small>已处理 {formatBytes(progress.processedBytes)} / {formatBytes(progress.totalBytes)}</small> : null}
            </div>
          ) : null}
          {error ? <div className="packageError" role="alert"><XCircle size={17} /><span>{error}</span></div> : null}
        </div>
        {showFooter ? (
          <footer>
            <span className="packageStepCounter">{inspection?.ok && step !== "done" ? `第 ${stepIndex + 1} 步，共 ${orderedSteps.length} 步` : ""}</span>
            <div>
              {step === "ai" ? <button type="button" className="primaryAction" disabled={!aiReady || busy} onClick={nextFromAi}>下一步</button> : null}
              {step === "voice" ? (
                <>
                  {inspection?.requirements?.ai ? <button type="button" className="secondaryAction" disabled={busy} onClick={() => setStep("ai")}>返回</button> : null}
                  <button type="button" className="primaryAction" disabled={!voiceReady || busy} onClick={() => setStep("confirm")}>下一步</button>
                </>
              ) : null}
              {step === "confirm" ? (
                <>
                  {inspection?.requirements?.gptSoVits || inspection?.requirements?.ai ? <button type="button" className="secondaryAction" disabled={busy} onClick={() => setStep(inspection.requirements?.gptSoVits ? "voice" : "ai")}>返回</button> : null}
                  <button type="button" className="primaryAction" disabled={busy} onClick={() => void commit()}>{busy ? "正在完成安装" : "安装桌宠"}</button>
                </>
              ) : null}
              {step === "done" ? <button type="button" className="primaryAction" onClick={onClose}>完成</button> : null}
            </div>
          </footer>
        ) : null}
      </div>
    </div>
  );
}
