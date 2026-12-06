import {
  AlertTriangle,
  CheckCircle2,
  FileAudio,
  FileCode2,
  FolderOpen,
  LoaderCircle,
  PlugZap,
  RefreshCw,
  Volume2,
  X,
  XCircle
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type {
  LocalPetSaveResult,
  LocalPetVoiceModelDraft,
  LocalPetVoiceModelInspectResult,
  LocalPetVoiceResourceCheckItem,
  LocalPetVoiceResourceKind,
  PetDefinition,
  PetVoiceInferenceDevice,
  PetVoiceLanguage,
  PetVoiceModelVersion
} from "../../../shared/types/pet";
import { defaultPetVoiceModelVersion } from "../../../shared/types/pet";
import { AppleSelect, PanelSaveActions } from "./EditorShared";

type VoiceConnectionState = "connected" | "failed";

const voiceLanguageOptions = [
  { value: "zh", label: "中文" },
  { value: "ja", label: "日语" },
  { value: "en", label: "英语" }
];

const voiceModelVersionOptions = [
  { value: "v1", label: "V1" },
  { value: "v2", label: "V2" },
  { value: "v3", label: "V3" },
  { value: "v4", label: "V4" },
  { value: "v2Pro", label: "V2 Pro" },
  { value: "v2ProPlus", label: "V2 Pro Plus" },
  { value: "v5dev", label: "V5 Dev" },
  { value: "v5turbo", label: "V5 Turbo" }
];

function createInitialVoiceDraft(pet: PetDefinition): LocalPetVoiceModelDraft {
  return {
    petId: pet.id,
    enabled: pet.voiceModelSettings?.enabled ?? pet.capabilities.voiceOutput,
    connected: pet.voiceModelSettings?.connected ?? false,
    modelVersion: pet.voiceModelSettings?.modelVersion ?? defaultPetVoiceModelVersion,
    gptSoVitsRootPath: pet.voiceModelSettings?.gptSoVitsRootPath,
    sovitsModelPath: pet.voiceModelSettings?.sovitsModelPath,
    gptModelPath: pet.voiceModelSettings?.gptModelPath,
    referenceAudioPath: pet.voiceModelSettings?.referenceAudioPath,
    referenceText: pet.voiceModelSettings?.referenceText ?? "",
    referenceLanguage: pet.voiceModelSettings?.referenceLanguage ?? pet.voiceModelSettings?.language ?? "zh",
    language: pet.voiceModelSettings?.language ?? "zh",
    playMode: "sentence",
    inferenceDevice: pet.voiceModelSettings?.inferenceDevice ?? "auto",
    halfPrecision: pet.voiceModelSettings?.halfPrecision ?? true,
    syncTextWithVoice: pet.voiceModelSettings?.syncTextWithVoice ?? true
  };
}

function getFileBaseName(filePath?: string): string {
  const trimmed = filePath?.trim();
  if (!trimmed) return "";
  return trimmed.split(/[\\/]/).at(-1) ?? trimmed;
}

function getAssetStateLabel(check?: LocalPetVoiceResourceCheckItem): string | undefined {
  if (!check) return undefined;
  if (check.state === "valid") return "可用";
  if (check.state === "missing") return "文件缺失";
  if (check.state === "invalid") return "异常";
  return undefined;
}

function VoiceAssetRow({
  icon,
  title,
  badge,
  filePath,
  hint,
  check,
  disabled,
  onPick
}: {
  icon: JSX.Element;
  title: string;
  badge: string;
  filePath?: string;
  hint: string;
  check?: LocalPetVoiceResourceCheckItem;
  disabled?: boolean;
  onPick: () => void;
}): JSX.Element {
  const trimmedPath = filePath?.trim() ?? "";
  const fileName = getFileBaseName(trimmedPath);
  const state = check?.state ?? (trimmedPath ? "empty" : "empty");
  const isBroken = state === "missing" || state === "invalid";
  const isValid = state === "valid" && Boolean(trimmedPath);
  const stateLabel = trimmedPath ? getAssetStateLabel(check) : undefined;
  const actionLabel = isBroken ? "重新选择" : trimmedPath ? "更换" : "选择文件";

  return (
    <div
      className={`voiceAssetRow${isBroken ? " broken" : isValid ? " valid" : ""}`}
    >
      <span className="voiceAssetIcon" aria-hidden="true">
        {isBroken ? <AlertTriangle size={17} /> : icon}
      </span>

      <div className="voiceAssetBody">
        <div className="voiceAssetTitleLine">
          <strong>{title}</strong>
          <span className="voiceAssetFormatTag">{badge}</span>
          {stateLabel ? (
            <span className={`voiceAssetStatusPill ${state}`}>
              {state === "valid" ? <CheckCircle2 size={11} aria-hidden="true" /> : <AlertTriangle size={11} aria-hidden="true" />}
              {stateLabel}
            </span>
          ) : null}
        </div>
        {trimmedPath ? (
          <p className="voiceAssetFileName" title={trimmedPath}>
            {fileName}
          </p>
        ) : (
          <p className="voiceAssetHint">{hint}</p>
        )}
        {isBroken && check?.message ? (
          <p className="voiceAssetError">{check.message}</p>
        ) : null}
      </div>

      <button
        className={`voiceAssetPickButton${isBroken ? " attention" : ""}`}
        type="button"
        disabled={disabled}
        onClick={onPick}
      >
        {actionLabel}
      </button>
    </div>
  );
}

export function VoicePanel({
  pet,
  onSavedPet,
  onDirtyChange
}: {
  pet: PetDefinition;
  onSavedPet?: (pet: PetDefinition) => void;
  onDirtyChange: (dirty: boolean) => void;
}): JSX.Element {
  const [draft, setDraft] = useState<LocalPetVoiceModelDraft>(() => createInitialVoiceDraft(pet));
  const [savedDraft, setSavedDraft] = useState<LocalPetVoiceModelDraft>(() => createInitialVoiceDraft(pet));
  const [connectionState, setConnectionState] = useState<VoiceConnectionState>(
    pet.voiceModelSettings?.connected ? "connected" : "failed"
  );
  const [connectionPopup, setConnectionPopup] = useState<"connecting" | "connected" | "disconnected" | undefined>();
  const connectionPopupTimerRef = useRef<number>();
  const [saving, setSaving] = useState(false);
  const [bannerError, setBannerError] = useState<string | undefined>();
  const [reconcileNotice, setReconcileNotice] = useState<string | undefined>();
  const [saveResult, setSaveResult] = useState<LocalPetSaveResult | undefined>();
  const [inspection, setInspection] = useState<LocalPetVoiceModelInspectResult | undefined>();
  const [inspecting, setInspecting] = useState(false);
  const inspectSeqRef = useRef(0);
  const previousPetIdRef = useRef(pet.id);
  const savedDraftRef = useRef(savedDraft);
  savedDraftRef.current = savedDraft;

  const connected = connectionState === "connected";
  const isConnecting = connectionPopup === "connecting";
  const optionsEditable = connected && draft.enabled;
  const runtimeEditable = !connected && !isConnecting;
  const popupHost = document.getElementById("editor-canvas-overlay") ?? document.body;

  const showConnectionPopup = (nextPopup: "connecting" | "connected" | "disconnected" | undefined): void => {
    if (connectionPopupTimerRef.current) {
      window.clearTimeout(connectionPopupTimerRef.current);
      connectionPopupTimerRef.current = undefined;
    }
    setConnectionPopup(nextPopup);
    if (nextPopup === "connected" || nextPopup === "disconnected") {
      connectionPopupTimerRef.current = window.setTimeout(() => {
        setConnectionPopup(undefined);
        connectionPopupTimerRef.current = undefined;
      }, 1200);
    }
  };

  useEffect(() => () => {
    if (connectionPopupTimerRef.current) window.clearTimeout(connectionPopupTimerRef.current);
  }, []);

  // Reset form state cleanly when switching to a different pet.
  useEffect(() => {
    if (previousPetIdRef.current === pet.id) {
      return;
    }
    previousPetIdRef.current = pet.id;
    const nextInitial = createInitialVoiceDraft(pet);
    setDraft(nextInitial);
    setSavedDraft(nextInitial);
    setConnectionState(nextInitial.connected ? "connected" : "failed");
    setBannerError(undefined);
    setReconcileNotice(undefined);
    setSaveResult(undefined);
    setInspection(undefined);
    onDirtyChange(false);
  }, [onDirtyChange, pet]);

  // Reflect unexpected backend process exit or external disconnect emitted via pet-config:changed.
  useEffect(() => {
    const incomingConnected = Boolean(pet.voiceModelSettings?.connected);
    if (!incomingConnected && connectionState === "connected" && !isConnecting) {
      setConnectionState("failed");
      setDraft((current) => ({ ...current, connected: false, enabled: false }));
      setSavedDraft((current) => ({ ...current, connected: false, enabled: false }));
      setReconcileNotice("本地语音服务已断开或停止运行，请按需重新连接。");
    }
  }, [connectionState, isConnecting, pet.voiceModelSettings?.connected]);

  const runInspection = useCallback(
    async (target: Pick<
      LocalPetVoiceModelDraft,
      "petId" | "modelVersion" | "gptSoVitsRootPath" | "sovitsModelPath" | "gptModelPath" | "referenceAudioPath"
    >): Promise<void> => {
      const inspectApi = window.desktopPet?.petConfig.inspectVoiceModelResources;
      if (!inspectApi) return;

      const seq = ++inspectSeqRef.current;
      setInspecting(true);
      try {
        const result = await inspectApi({
          petId: target.petId,
          modelVersion: target.modelVersion,
          gptSoVitsRootPath: target.gptSoVitsRootPath,
          sovitsModelPath: target.sovitsModelPath,
          gptModelPath: target.gptModelPath,
          referenceAudioPath: target.referenceAudioPath
        });
        if (seq !== inspectSeqRef.current) return;
        setInspection(result);

        if (result.reconciledDisconnected) {
          setConnectionState("failed");
          setDraft((current) => ({ ...current, connected: false, enabled: false }));
          setSavedDraft((current) => ({ ...current, connected: false, enabled: false }));
          setReconcileNotice("检测到本地语音服务已停止，已自动同步为未连接状态。");
        }
      } catch {
        // Ignore transient inspection errors; explicit connect/save still reports full validation details.
      } finally {
        if (seq === inspectSeqRef.current) {
          setInspecting(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runInspection({
        petId: draft.petId,
        modelVersion: draft.modelVersion,
        gptSoVitsRootPath: draft.gptSoVitsRootPath,
        sovitsModelPath: draft.sovitsModelPath,
        gptModelPath: draft.gptModelPath,
        referenceAudioPath: draft.referenceAudioPath
      });
    }, 220);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    draft.gptModelPath,
    draft.gptSoVitsRootPath,
    draft.modelVersion,
    draft.petId,
    draft.referenceAudioPath,
    draft.sovitsModelPath,
    runInspection
  ]);

  const markVoiceDirty = (nextDraft: LocalPetVoiceModelDraft): void => {
    onDirtyChange(JSON.stringify(nextDraft) !== JSON.stringify(savedDraftRef.current));
  };

  const updateVoiceDraft = (patch: Partial<LocalPetVoiceModelDraft>): void => {
    setBannerError(undefined);
    setSaveResult(undefined);
    setDraft((currentDraft) => {
      const nextDraft = {
        ...currentDraft,
        ...patch
      };

      markVoiceDirty(nextDraft);

      return nextDraft;
    });
  };

  const pickRootDirectory = async (): Promise<void> => {
    const pickResult = await window.desktopPet?.petPackage.pickGptSoVitsRoot();
    if (!pickResult?.ok || !pickResult.directoryPath) {
      if (pickResult && !pickResult.ok && !pickResult.canceled) {
        setBannerError(pickResult.message);
      }
      return;
    }

    updateVoiceDraft({ gptSoVitsRootPath: pickResult.directoryPath });
  };

  const pickVoiceFile = async (kind: LocalPetVoiceResourceKind): Promise<void> => {
    const pickResult = await window.desktopPet?.petConfig.pickVoiceModelFile(kind);

    if (!pickResult?.ok || !pickResult.filePath) {
      if (pickResult && !pickResult.ok && pickResult.message !== "未选择文件。") {
        setSaveResult(undefined);
        setBannerError(pickResult.message);
      }
      return;
    }

    const patch: Partial<LocalPetVoiceModelDraft> =
      kind === "sovits"
        ? { sovitsModelPath: pickResult.filePath }
        : kind === "gpt"
          ? { gptModelPath: pickResult.filePath }
          : { referenceAudioPath: pickResult.filePath };

    updateVoiceDraft(patch);
  };

  const connectVoiceService = async (): Promise<void> => {
    showConnectionPopup("connecting");
    setBannerError(undefined);
    setReconcileNotice(undefined);
    setSaveResult(undefined);
    const connectionResult = await window.desktopPet?.petConfig.testVoiceModelConnection(draft);

    if (connectionResult?.ok) {
      const connectedDraft: LocalPetVoiceModelDraft = {
        ...draft,
        connected: true,
        enabled: true
      };
      const persisted = await window.desktopPet?.petConfig.saveVoiceModel(connectedDraft);

      if (!persisted?.ok || !persisted.pet) {
        setConnectionState("failed");
        showConnectionPopup(undefined);
        setBannerError(persisted?.message ?? "连接成功，但保存连接状态失败。");
        return;
      }

      setConnectionState("connected");
      setDraft(connectedDraft);
      setSavedDraft(connectedDraft);
      setBannerError(undefined);
      onDirtyChange(false);
      onSavedPet?.(persisted.pet);
      showConnectionPopup("connected");
      void runInspection(connectedDraft);
      return;
    }

    setConnectionState("failed");
    showConnectionPopup(undefined);
    updateVoiceDraft({
      connected: false,
      enabled: false
    });
    setBannerError(connectionResult?.message ?? "连接失败，请检查本地 GPT-SoVITS 目录和模型文件。");
    void runInspection(draft);
  };

  const disconnectVoiceService = async (): Promise<void> => {
    setBannerError(undefined);
    setReconcileNotice(undefined);
    const disconnectResult = await window.desktopPet?.petConfig.disconnectVoiceModel(pet.id);
    const disconnected = Boolean(disconnectResult?.ok);
    const disconnectedDraft: LocalPetVoiceModelDraft = {
      ...draft,
      connected: false,
      enabled: false
    };

    setConnectionState("failed");
    setSaveResult(undefined);
    setDraft(disconnectedDraft);
    setSavedDraft(disconnectedDraft);
    if (!disconnected) {
      setBannerError(disconnectResult?.message ?? "断开连接失败。");
    }
    showConnectionPopup(disconnected ? "disconnected" : undefined);
    onDirtyChange(false);
    onSavedPet?.({
      ...pet,
      capabilities: {
        ...pet.capabilities,
        voiceOutput: false
      },
      voiceModelSettings: pet.voiceModelSettings
        ? {
            ...pet.voiceModelSettings,
            connected: false,
            enabled: false
          }
        : undefined
    });
  };

  const toggleConnection = async (): Promise<void> => {
    if (connected) {
      await disconnectVoiceService();
      return;
    }

    if (isConnecting) {
      return;
    }

    await connectVoiceService();
  };

  const saveVoiceModel = async (draftOverride?: LocalPetVoiceModelDraft): Promise<void> => {
    if (pet.id === "new-pet") {
      const nextSaveResult: LocalPetSaveResult = {
        ok: false,
        message: "请先保存基础信息，再配置声音模型。"
      };

      setBannerError(nextSaveResult.message);
      setSaveResult(nextSaveResult);
      return;
    }

    setSaving(true);
    setSaveResult(undefined);
    setBannerError(undefined);

    try {
      const draftToSave = draftOverride ?? draft;
      const persisted = await window.desktopPet?.petConfig.saveVoiceModel(draftToSave);

      if (!persisted) {
        return;
      }

      if (persisted.ok && persisted.pet) {
        setDraft(draftToSave);
        setSavedDraft(draftToSave);
        setSaveResult(persisted);
        onDirtyChange(false);
        onSavedPet?.(persisted.pet);
      } else {
        setSaveResult(persisted);
        setBannerError(persisted.message);
      }
    } finally {
      setSaving(false);
    }
  };

  const assetChecks = [inspection?.sovits, inspection?.gpt, inspection?.referenceAudio];
  const selectedAssetCount = [draft.sovitsModelPath, draft.gptModelPath, draft.referenceAudioPath]
    .filter((value) => Boolean(value?.trim()))
    .length;
  const brokenAssetCount = assetChecks.filter(
    (item) => item?.state === "missing" || item?.state === "invalid"
  ).length;
  const validAssetCount = assetChecks.filter((item) => item?.state === "valid").length;
  const rootBroken = inspection?.root.state === "missing" || inspection?.root.state === "invalid";
  const rootValid = inspection?.root.state === "valid";
  const hasAnyBrokenResource = rootBroken || brokenAssetCount > 0;
  const resourcesChangedWhileConnected =
    connected &&
    (draft.sovitsModelPath !== savedDraft.sovitsModelPath ||
      draft.gptModelPath !== savedDraft.gptModelPath ||
      draft.gptSoVitsRootPath !== savedDraft.gptSoVitsRootPath);

  const heroStatus = isConnecting
    ? { tone: "connecting", label: "连接中…" }
    : connected
      ? { tone: "online", label: "已连接" }
      : hasAnyBrokenResource
        ? { tone: "warn", label: "资源失效" }
        : { tone: "idle", label: "未连接" };

  return (
    <div className="editorPanel voiceEditorPanel">
      {connectionPopup
        ? createPortal(
            <div
              className={`voiceConnectPopup voiceConnectionPopup ${connectionPopup === "connecting" ? "connecting" : "success"}`}
              role="status"
              aria-live="polite"
            >
              <span className="voiceConnectionIcon" aria-hidden="true">
                {connectionPopup === "connecting" ? <LoaderCircle size={22} /> : <CheckCircle2 size={22} />}
              </span>
              <div className="voiceConnectionCopy">
                <strong>
                  {connectionPopup === "connecting"
                    ? "正在连接声音服务"
                    : connectionPopup === "connected"
                      ? "声音服务已连接"
                      : "声音服务已断开"}
                </strong>
                <p>
                  {connectionPopup === "connecting"
                    ? "正在启动或检测本机 GPT-SoVITS 并执行合成测试。"
                    : connectionPopup === "connected"
                      ? "GPT-SoVITS 已就绪，可以生成和播放语音。"
                      : "当前桌宠的语音服务已安全断开。"}
                </p>
              </div>
            </div>,
            popupHost
          )
        : null}

      <section className="voiceHeroCard" aria-label="声音模型状态">
        <div className="voiceHeroLead">
          <span className={`voiceHeroIcon ${heroStatus.tone}`} aria-hidden="true">
            <Volume2 size={20} />
          </span>
          <div className="voiceHeroCopy">
            <div className="voiceHeroTitleRow">
              <h2>声音模型</h2>
              <span className={`voiceHeroStatusPill ${heroStatus.tone}`}>
                <span className="voiceHeroStatusDot" aria-hidden="true" />
                {heroStatus.label}
              </span>
            </div>
            <p>绑定本地 GPT-SoVITS 服务，为当前桌宠提供实时语音回复。</p>
          </div>
        </div>
        <div className="voiceHeroActions">
          <button
            className="voiceRefreshButton"
            type="button"
            disabled={inspecting || isConnecting}
            title="重新检查本地目录与模型文件"
            aria-label="重新检查本地资源"
            onClick={() =>
              void runInspection({
                petId: draft.petId,
                modelVersion: draft.modelVersion,
                gptSoVitsRootPath: draft.gptSoVitsRootPath,
                sovitsModelPath: draft.sovitsModelPath,
                gptModelPath: draft.gptModelPath,
                referenceAudioPath: draft.referenceAudioPath
              })
            }
          >
            <RefreshCw size={15} className={inspecting ? "spinning" : undefined} />
          </button>
          <button
            className={connected ? "voiceConnectPrimary disconnect" : "voiceConnectPrimary"}
            type="button"
            disabled={isConnecting}
            onClick={() => void toggleConnection()}
          >
            {isConnecting ? (
              <LoaderCircle size={15} className="spinning" />
            ) : connected ? (
              <XCircle size={15} />
            ) : (
              <PlugZap size={15} />
            )}
            <span>{connected ? "断开连接" : isConnecting ? "连接中…" : "连接服务"}</span>
          </button>
        </div>
      </section>

      {reconcileNotice ? (
        <div className="voiceInlineAlert info" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{reconcileNotice}</span>
          <button
            type="button"
            className="voiceAlertClose"
            aria-label="关闭提示"
            onClick={() => setReconcileNotice(undefined)}
          >
            <X size={14} />
          </button>
        </div>
      ) : null}

      {bannerError ? (
        <div className="voiceInlineAlert error" role="alert">
          <XCircle size={16} aria-hidden="true" />
          <div className="voiceAlertMessage">{bannerError}</div>
          <button
            type="button"
            className="voiceAlertClose"
            aria-label="关闭错误提示"
            onClick={() => setBannerError(undefined)}
          >
            <X size={14} />
          </button>
        </div>
      ) : null}

      {resourcesChangedWhileConnected ? (
        <div className="voiceInlineAlert info" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>模型或目录路径已修改，请先断开并重新连接服务以加载新模型。</span>
        </div>
      ) : null}

      <section className="voiceConfigCard voiceSectionCard" aria-label="运行环境">
        <div className="voiceSectionHead">
          <div>
            <h3>运行环境</h3>
            <p>
              {connected
                ? "服务运行中，如需调整版本、设备或半精度请先断开连接。"
                : "选择本机完整的 GPT-SoVITS 文件夹与推理参数。"}
            </p>
          </div>
          {rootValid ? (
            <span className="voiceSummaryChip ok">
              <CheckCircle2 size={12} aria-hidden="true" />
              目录可用
            </span>
          ) : rootBroken ? (
            <span className="voiceSummaryChip broken">
              <AlertTriangle size={12} aria-hidden="true" />
              目录异常
            </span>
          ) : null}
        </div>

        <div className="formField">
          <span>GPT-SoVITS 本地目录</span>
          <div className={`voicePathInputRow${rootBroken ? " broken" : ""}`}>
            <input
              value={draft.gptSoVitsRootPath ?? ""}
              placeholder="例如：D:\AI-Models\GPT-SoVITS"
              aria-label="GPT-SoVITS 本地目录"
              onChange={(event) => updateVoiceDraft({ gptSoVitsRootPath: event.target.value })}
            />
            <button
              type="button"
              className="voicePathBrowseButton"
              disabled={isConnecting}
              onClick={() => void pickRootDirectory()}
            >
              <FolderOpen size={15} aria-hidden="true" />
              <span>选择目录</span>
            </button>
          </div>
          {rootBroken && inspection?.root.message ? (
            <small className="voiceFieldError">{inspection.root.message}</small>
          ) : null}
        </div>

        <div className="voiceTwoColGrid">
          <label className="formField">
            <span>模型版本</span>
            <AppleSelect
              value={draft.modelVersion}
              disabled={!runtimeEditable}
              ariaLabel="GPT-SoVITS 模型版本"
              options={voiceModelVersionOptions}
              onChange={(nextVersion) =>
                updateVoiceDraft({ modelVersion: nextVersion as PetVoiceModelVersion })
              }
            />
          </label>
          <label className="formField">
            <span>推理设备</span>
            <AppleSelect
              value={draft.inferenceDevice}
              disabled={!runtimeEditable}
              ariaLabel="语音推理设备"
              options={[
                { value: "auto", label: "自动检测" },
                { value: "cuda", label: "CUDA（显卡加速）" },
                { value: "cpu", label: "CPU" }
              ]}
              onChange={(nextDeviceValue) => {
                const nextDevice = nextDeviceValue as PetVoiceInferenceDevice;

                updateVoiceDraft({
                  inferenceDevice: nextDevice,
                  halfPrecision: nextDevice === "cpu" ? false : draft.halfPrecision
                });
              }}
            />
          </label>
        </div>

        <div className="voiceSwitchRow borderedTop">
          <div className="voiceSwitchCopy">
            <strong>半精度推理（FP16）</strong>
            <span>CUDA 可用时显著减少显存占用并加快语音生成速度。</span>
          </div>
          <label
            className={
              runtimeEditable && draft.inferenceDevice !== "cpu"
                ? "settingsSwitch"
                : "settingsSwitch disabled"
            }
          >
            <input
              type="checkbox"
              checked={draft.halfPrecision}
              disabled={!runtimeEditable || draft.inferenceDevice === "cpu"}
              onChange={(event) => updateVoiceDraft({ halfPrecision: event.target.checked })}
            />
            <span />
          </label>
        </div>
      </section>

      <section className="voiceConfigCard voiceSectionCard" aria-label="模型与参考音频">
        <div className="voiceSectionHead">
          <div>
            <h3>模型与参考音频</h3>
            <p>仅保存本地文件路径引用；若文件被移动或删除，会在此直接标出。</p>
          </div>
          {brokenAssetCount > 0 ? (
            <span className="voiceSummaryChip broken">
              <AlertTriangle size={12} aria-hidden="true" />
              {brokenAssetCount} 项失效
            </span>
          ) : validAssetCount === 3 ? (
            <span className="voiceSummaryChip ok">
              <CheckCircle2 size={12} aria-hidden="true" />
              3 / 3 已就绪
            </span>
          ) : (
            <span className="voiceSummaryChip neutral">
              {selectedAssetCount} / 3 已选择
            </span>
          )}
        </div>

        <div className="voiceAssetList">
          <VoiceAssetRow
            icon={<FileCode2 size={17} />}
            title="SoVITS 模型"
            badge=".pth"
            filePath={draft.sovitsModelPath}
            hint="尚未选择，支持任意本地目录中的 .pth 模型文件"
            check={inspection?.sovits}
            disabled={isConnecting}
            onPick={() => void pickVoiceFile("sovits")}
          />
          <VoiceAssetRow
            icon={<FileCode2 size={17} />}
            title="GPT 模型"
            badge=".ckpt"
            filePath={draft.gptModelPath}
            hint="尚未选择，支持任意本地目录中的 .ckpt 模型文件"
            check={inspection?.gpt}
            disabled={isConnecting}
            onPick={() => void pickVoiceFile("gpt")}
          />
          <VoiceAssetRow
            icon={<FileAudio size={17} />}
            title="参考音频"
            badge="3-10 秒"
            filePath={draft.referenceAudioPath}
            hint="尚未选择，建议使用无背景杂音的 3–10 秒干声"
            check={inspection?.referenceAudio}
            disabled={isConnecting}
            onPick={() => void pickVoiceFile("referenceAudio")}
          />
        </div>

        <label className="formField voiceRefTextField">
          <span>参考文本</span>
          <textarea
            rows={3}
            value={draft.referenceText}
            placeholder="填写与参考音频内容完全一致的台词"
            onChange={(event) => updateVoiceDraft({ referenceText: event.target.value })}
          />
        </label>

        <div className="voiceTwoColGrid">
          <label className="formField">
            <span>参考音频语言</span>
            <AppleSelect
              value={draft.referenceLanguage}
              ariaLabel="参考音频语言"
              options={voiceLanguageOptions}
              onChange={(nextLanguage) =>
                updateVoiceDraft({ referenceLanguage: nextLanguage as PetVoiceLanguage })
              }
            />
          </label>
          <label className="formField">
            <span>桌宠输出语言</span>
            <AppleSelect
              value={draft.language}
              ariaLabel="语音回复语言"
              options={voiceLanguageOptions}
              onChange={(nextLanguage) => updateVoiceDraft({ language: nextLanguage as PetVoiceLanguage })}
            />
          </label>
        </div>
      </section>

      <section className="voiceConfigCard voiceSectionCard" aria-label="语音回复设置">
        <div className="voiceSectionHead compact">
          <div>
            <h3>回复与播放</h3>
          </div>
        </div>

        <div className="voiceSwitchRow">
          <div className="voiceSwitchCopy">
            <strong>启用语音回复</strong>
            <span>
              {connected
                ? "连接成功后已自动开启；关闭后仅展示文字与字幕，保留全部资源配置。"
                : "需先连接上方本地语音服务后方可开启。"}
            </span>
          </div>
          <label className={connected ? "settingsSwitch" : "settingsSwitch disabled"}>
            <input
              type="checkbox"
              checked={draft.enabled}
              disabled={!connected}
              onChange={(event) =>
                updateVoiceDraft({
                  enabled: event.target.checked
                })
              }
            />
            <span />
          </label>
        </div>

        <div className="voiceSwitchRow borderedTop">
          <div className="voiceSwitchCopy">
            <strong>首句就绪后输出</strong>
            <span>等待首句音频合成完成后再同步显示字幕并播放，同时流式预合成后续句子。</span>
          </div>
          <label className={optionsEditable ? "settingsSwitch" : "settingsSwitch disabled"}>
            <input
              type="checkbox"
              checked={draft.syncTextWithVoice}
              disabled={!optionsEditable}
              onChange={(event) =>
                updateVoiceDraft({
                  syncTextWithVoice: event.target.checked,
                  playMode: "sentence"
                })
              }
            />
            <span />
          </label>
        </div>
      </section>

      <PanelSaveActions
        onSave={() => void saveVoiceModel()}
        saving={saving}
        result={saveResult}
        saved={Boolean(saveResult?.ok)}
      />
    </div>
  );
}
