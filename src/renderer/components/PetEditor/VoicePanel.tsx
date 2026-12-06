import { CheckCircle2, FileAudio, FileCode2, LoaderCircle, PlugZap, Volume2, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LocalPetSaveResult, PetDefinition, PetVoiceInferenceDevice, PetVoiceLanguage, PetVoiceModelVersion, LocalPetVoiceModelDraft, LocalPetVoiceResourceKind } from "../../../shared/types/pet";
import { defaultPetVoiceModelVersion } from "../../../shared/types/pet";
import { AppleSelect, PanelSaveActions, VoiceFileRow } from "./EditorShared";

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

export function VoicePanel({
  pet,
  onSavedPet,
  onDirtyChange
}: {
  pet: PetDefinition;
  onSavedPet?: (pet: PetDefinition) => void;
  onDirtyChange: (dirty: boolean) => void;
}): JSX.Element {
  const initialVoiceDraft: LocalPetVoiceModelDraft = {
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
  const [draft, setDraft] = useState<LocalPetVoiceModelDraft>(initialVoiceDraft);
  const [savedDraft, setSavedDraft] = useState<LocalPetVoiceModelDraft>(initialVoiceDraft);
  const [connectionState, setConnectionState] = useState<VoiceConnectionState>(
    initialVoiceDraft.connected ? "connected" : "failed"
  );
  const [connectionPopup, setConnectionPopup] = useState<"connecting" | "connected" | "disconnected" | undefined>();
  const connectionPopupTimerRef = useRef<number>();
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<LocalPetSaveResult | undefined>();
  const [saveResult, setSaveResult] = useState<LocalPetSaveResult | undefined>();
  const connected = connectionState === "connected";
  const optionsEditable = connected && draft.enabled;
  const runtimeEditable = !connected && connectionPopup !== "connecting";
  const serviceStatusText =
    connectionPopup === "connecting" ? "连接中" : connected ? "已连接" : "未连接";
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

  useEffect(() => {
    if (!result || result === saveResult) {
      return;
    }

    const dismissTimer = window.setTimeout(() => {
      setResult((currentResult) => (currentResult === result ? undefined : currentResult));
    }, result.ok ? 1400 : 2200);

    return () => {
      window.clearTimeout(dismissTimer);
    };
  }, [result, saveResult]);

  const markVoiceDirty = (nextDraft: LocalPetVoiceModelDraft): void => {
    onDirtyChange(JSON.stringify(nextDraft) !== JSON.stringify(savedDraft));
  };

  const updateVoiceDraft = (patch: Partial<LocalPetVoiceModelDraft>): void => {
    setResult(undefined);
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

  const pickVoiceFile = async (kind: LocalPetVoiceResourceKind): Promise<void> => {
    const pickResult = await window.desktopPet?.petConfig.pickVoiceModelFile(kind);

    if (!pickResult?.ok || !pickResult.filePath) {
      if (pickResult && !pickResult.ok) {
        setSaveResult(undefined);
        setResult({
          ok: false,
          message: pickResult.message
        });
      }
      return;
    }

    const patch: Partial<LocalPetVoiceModelDraft> =
      kind === "sovits"
        ? {
            sovitsModelPath: pickResult.filePath
          }
        : kind === "gpt"
          ? {
              gptModelPath: pickResult.filePath
            }
          : {
              referenceAudioPath: pickResult.filePath
            };

    updateVoiceDraft(patch);
  };

  const connectVoiceService = async (): Promise<void> => {
    showConnectionPopup("connecting");
    setSaveResult(undefined);
    const connectionResult = await window.desktopPet?.petConfig.testVoiceModelConnection(draft);

    if (connectionResult?.ok) {
      const connectedDraft = {
        ...draft,
        connected: true,
        enabled: true
      };
      const saveResult = await window.desktopPet?.petConfig.saveVoiceModel(connectedDraft);

      if (!saveResult?.ok || !saveResult.pet) {
        setConnectionState("failed");
        showConnectionPopup(undefined);
        setResult({
          ok: false,
          message: saveResult?.message ?? "连接成功，但保存连接状态失败。"
        });
        return;
      }

      setConnectionState("connected");
      setDraft(connectedDraft);
      setSavedDraft(connectedDraft);
      setResult(undefined);
      onDirtyChange(false);
      onSavedPet?.(saveResult.pet);
      showConnectionPopup("connected");
      return;
    }

    setConnectionState("failed");
    showConnectionPopup(undefined);
    updateVoiceDraft({
      connected: false,
      enabled: false
    });
    setResult({
      ok: false,
      message: connectionResult?.message ?? "连接失败。"
    });
  };

  const disconnectVoiceService = async (): Promise<void> => {
    const disconnectResult = await window.desktopPet?.petConfig.disconnectVoiceModel();
    const disconnected = Boolean(disconnectResult?.ok);
    const disconnectedDraft = {
      ...draft,
      connected: false,
      enabled: false
    };

    setConnectionState("failed");
    setSaveResult(undefined);
    setDraft(disconnectedDraft);
    setSavedDraft(disconnectedDraft);
    setResult(disconnected ? undefined : {
      ok: false,
      message: disconnectResult?.message ?? "断开连接失败。"
    });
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

    if (connectionPopup === "connecting") {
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

      setResult(nextSaveResult);
      setSaveResult(nextSaveResult);
      return;
    }

    setSaving(true);
    setSaveResult(undefined);

    try {
      const draftToSave = draftOverride ?? draft;
      const saveResult = await window.desktopPet?.petConfig.saveVoiceModel(draftToSave);

      if (!saveResult) {
        return;
      }

      if (saveResult.ok && saveResult.pet) {
        setDraft(draftToSave);
        setSavedDraft(draftToSave);
        setResult(saveResult);
        setSaveResult(saveResult);
        onDirtyChange(false);
        onSavedPet?.(saveResult.pet);
      } else {
        setResult(saveResult);
        setSaveResult(saveResult);
      }
    } finally {
      setSaving(false);
    }
  };

  const saveVoiceRootPath = async (): Promise<void> => {
    await saveVoiceModel({
      ...draft,
      gptSoVitsRootPath: draft.gptSoVitsRootPath?.trim(),
      connected: false,
      enabled: draft.enabled && connected
    });
  };

  return (
    <div className="editorPanel voiceEditorPanel">
      {connectionPopup
        ? createPortal(
            <div className={`voiceConnectPopup voiceConnectionPopup ${connectionPopup === "connecting" ? "connecting" : "success"}`} role="status" aria-live="polite">
              <span className="voiceConnectionIcon" aria-hidden="true">
                {connectionPopup === "connecting" ? <LoaderCircle size={22} /> : <CheckCircle2 size={22} />}
              </span>
              <div className="voiceConnectionCopy">
                <strong>{connectionPopup === "connecting" ? "正在连接声音服务" : connectionPopup === "connected" ? "声音服务已连接" : "声音服务已断开"}</strong>
                <p>{connectionPopup === "connecting" ? "正在检查 GPT-SoVITS 服务和声音资源。" : connectionPopup === "connected" ? "GPT-SoVITS 已就绪，可以生成和播放语音。" : "GPT-SoVITS 已断开，需要时可以重新连接。"}</p>
              </div>
            </div>,
            popupHost
          )
        : null}

      <div className="panelTitleRow">
        <div>
          <h2>声音模型</h2>
          <p>为当前桌宠绑定本地 GPT-SoVITS 服务，保存服务地址、模型路径、参考音频和参考文本。</p>
        </div>
      </div>

      <section className="voiceConfigCard voiceResourceCard" aria-label="资源配置">
        <div className="voiceCardHeader">
          <div>
            <span className="sectionIconTitle">
              <Volume2 size={19} />
              <h2>资源配置</h2>
            </span>
            <p>使用本机默认 GPT-SoVITS 地址，选择声音资源后再连接。</p>
          </div>
          <button
            className={connected ? "connectAction disconnect" : "connectAction"}
            type="button"
            disabled={connectionPopup === "connecting"}
            onClick={() => void toggleConnection()}
          >
            {connected ? <XCircle size={16} /> : <PlugZap size={16} />}
            {connected ? "断开连接" : connectionPopup === "connecting" ? "连接中" : "连接"}
          </button>
        </div>
        <label className="formField">
          <span>GPT-SoVITS 本地根目录（完整文件夹路径）</span>
          <input
            value={draft.gptSoVitsRootPath ?? ""}
            placeholder="例如：D:\\gpt\\GPT-SoVITS"
            onChange={(event) => updateVoiceDraft({ gptSoVitsRootPath: event.target.value })}
          />
        </label>

        <div className="voiceRuntimeGrid">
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
                { value: "cuda", label: "CUDA" },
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
          <div className="voiceOptionToggle compact">
            <div>
              <h3>半精度推理</h3>
              <p>CUDA 可用时减少显存占用。</p>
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
        </div>

        <div className="voiceFileList">
          <VoiceFileRow
            icon={<FileCode2 size={18} />}
            title="SoVITS 模型"
            fileName={draft.sovitsModelPath}
            hint=".pth，可放在项目外任意本地目录"
            onPick={() => void pickVoiceFile("sovits")}
          />
          <VoiceFileRow
            icon={<FileCode2 size={18} />}
            title="GPT 模型"
            fileName={draft.gptModelPath}
            hint=".ckpt，只保存路径引用"
            onPick={() => void pickVoiceFile("gpt")}
          />
          <VoiceFileRow
            icon={<FileAudio size={18} />}
            title="参考音频"
            fileName={draft.referenceAudioPath}
            hint="干净的参考音频，时长 3-10 秒"
            onPick={() => void pickVoiceFile("referenceAudio")}
          />
        </div>

        <label className="formField">
          <span>参考文本</span>
          <textarea
            rows={4}
            value={draft.referenceText}
            placeholder="参考音频对应的文本"
            onChange={(event) => updateVoiceDraft({ referenceText: event.target.value })}
          />
        </label>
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
      </section>

      <section className="voiceConfigCard voiceEnableSection" aria-label="启用语音回复">
        <div className="voiceEnableCopy">
          <h3>启用语音回复</h3>
          <p>
            {connected
              ? "连接成功后已自动打开。关闭后仍可保留资源配置，只显示文字和字幕。"
              : "关闭后仍可保留资源配置，只显示文字和字幕。"}
          </p>
        </div>
        <label className={connected ? "voiceToggle" : "voiceToggle disabled"}>
          <span>关闭</span>
          <input
            type="checkbox"
            checked={draft.enabled}
            disabled={!connected}
            onChange={(event) => {
              updateVoiceDraft({
                enabled: event.target.checked
              });
            }}
          />
          <i aria-hidden="true" />
          <span>打开</span>
        </label>
      </section>

      <section
        className={optionsEditable ? "voiceEnabledOptions" : "voiceEnabledOptions disabled"}
        aria-label="语音回复选项"
      >
        <label className="formField">
          <span>输出语言</span>
          <AppleSelect
            value={draft.language}
            disabled={!optionsEditable}
            ariaLabel="语音回复语言"
            options={voiceLanguageOptions}
            onChange={(nextLanguage) => updateVoiceDraft({ language: nextLanguage as PetVoiceLanguage })}
          />
        </label>
        <div className="voiceOptionToggle">
          <div>
            <h3>首句就绪后输出</h3>
            <p>开启后会先等首句音频就绪再显示和播放；等待时会继续流式预合成后续句子。</p>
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

      {result && result !== saveResult
        ? createPortal(
            <div
              className={result.ok ? "voiceConnectPopup voiceFeedbackPopup success" : "voiceConnectPopup voiceFeedbackPopup error"}
              role={result.ok ? "status" : "alert"}
              aria-live={result.ok ? "polite" : "assertive"}
            >
              <span className="voiceFeedbackIcon" aria-hidden="true">
                {result.ok ? <CheckCircle2 size={22} /> : <XCircle size={22} />}
              </span>
              <strong>{result.ok ? "操作成功" : "操作未完成"}</strong>
              <p>{result.message}</p>
            </div>,
            popupHost
          )
        : null}

      <PanelSaveActions
        onSave={() => void saveVoiceModel()}
        saving={saving}
        result={saveResult}
        saved={Boolean(saveResult?.ok)}
      />
    </div>
  );
}
