import {
  BookHeart,
  CheckCircle2,
  ChevronRight,
  Ellipsis,
  FolderOpen,
  Palette,
  Pause,
  Pencil,
  Play,
  Sparkles,
  Trash2,
  Volume2,
  X,
  XCircle
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from "react";
import type {
  BuiltInPetUiTheme,
  LocalPetSaveResult,
  LocalPetVoiceModelDraft,
  PetCustomTheme,
  PetDefinition
} from "../../../shared/types/pet";
import type { PetWindowState } from "../../../shared/types/window";
import type { ActiveEditorPanel } from "../PetEditor/editorNavigation";
import { Live2DCanvas } from "../../live2d/Live2DCanvas";
import { hasUsableLive2DModel } from "../../pets/petSources";
import { buildVoiceDraft, getVoiceReadiness } from "./petStageState";

interface PetStageProps {
  pet: PetDefinition;
  isActive: boolean;
  petWindowState: PetWindowState;
  onActivate: () => void | Promise<void>;
  onDeactivate: () => void | Promise<void>;
  onEditPet: (initialPanel?: ActiveEditorPanel) => void;
  onOpenMemoryBook: () => void;
  onDeletePet: () => void | Promise<void>;
  onCloseDetails: () => void;
  onVoiceConnected?: () => void | Promise<void>;
  onPreviewImageCached?: (petId: string, modelPath: string, previewImage: string) => void;
}

const uiThemeLabels: Record<BuiltInPetUiTheme, string> = {
  soft: "软糖风",
  rock: "摇滚风",
  pixel: "像素风",
  journal: "手账风",
  cyber: "赛博风",
  minimal: "极简风"
};

function getCustomThemeStyle(theme: PetCustomTheme | undefined): CSSProperties | undefined {
  if (!theme?.tokens) {
    return undefined;
  }

  const { tokens } = theme;

  return {
    "--custom-theme-background": tokens.background,
    "--custom-theme-surface": tokens.surface,
    "--custom-theme-pet-surface": tokens.petSurface ?? tokens.surface,
    "--custom-theme-header-surface": tokens.headerSurface ?? tokens.surface,
    "--custom-theme-header-text": tokens.headerText ?? tokens.text,
    "--custom-theme-input-surface": tokens.inputSurface ?? tokens.surface,
    "--custom-theme-user-surface": tokens.userSurface ?? tokens.petSurface ?? tokens.surface,
    "--custom-theme-text": tokens.text,
    "--custom-theme-muted": tokens.mutedText,
    "--custom-theme-accent": tokens.accent,
    "--custom-theme-accent-strong": tokens.accentStrong ?? tokens.accent,
    "--custom-theme-decoration-primary": tokens.decorationPrimary ?? tokens.accent,
    "--custom-theme-decoration-secondary": tokens.decorationSecondary ?? tokens.accentStrong ?? tokens.accent,
    "--custom-theme-watermark": tokens.watermarkColor ?? `color-mix(in srgb, ${tokens.accent} 9%, transparent)`,
    "--custom-theme-border": tokens.border,
    "--custom-theme-shadow": tokens.shadow ?? "none",
    "--custom-theme-radius": `${tokens.radius ?? 14}px`
  } as CSSProperties;
}

export function PetStage({
  pet,
  isActive,
  petWindowState,
  onActivate,
  onDeactivate,
  onEditPet,
  onOpenMemoryBook,
  onDeletePet,
  onCloseDetails,
  onVoiceConnected,
  onPreviewImageCached
}: PetStageProps): JSX.Element {
  const [voiceConnecting, setVoiceConnecting] = useState(false);
  const [voiceResult, setVoiceResult] = useState<LocalPetSaveResult | undefined>();
  const [voiceNotice, setVoiceNotice] = useState<{
    title: string;
    message: string;
    showSettingsAction: boolean;
  } | undefined>();
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [capturedPreview, setCapturedPreview] = useState<{ key: string; src: string } | undefined>();
  const [failedPreview, setFailedPreview] = useState<{ key: string; src: string } | undefined>();
  const persistedPreviewKeyRef = useRef<string | undefined>();
  const rawMenuId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const moreMenuId = `stage-more-menu-${rawMenuId}`;
  const moreTriggerId = `stage-more-trigger-${rawMenuId}`;
  const moreAnchorName = `--stage-more-anchor-${rawMenuId}`;
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const morePopoverRef = useRef<HTMLDivElement>(null);

  const voiceModelSettings = pet.voiceModelSettings;
  const uiTheme = pet.uiSettings?.theme ?? "soft";
  const uiThemeLabel = uiTheme === "custom"
    ? pet.uiSettings?.customTheme?.name ?? "自定义主题"
    : uiThemeLabels[uiTheme];
  const customThemeStyle = getCustomThemeStyle(
    uiTheme === "custom" ? pet.uiSettings?.customTheme : undefined
  );
  const hasModel = hasUsableLive2DModel(pet);
  const previewModelKey = `${pet.id}-${pet.modelPath}-${pet.live2dSettings?.format ?? "auto"}`;
  const localCapturedPreviewSrc =
    capturedPreview?.key === previewModelKey ? capturedPreview.src : undefined;
  const persistedPreviewSrc =
    pet.previewImage &&
    !(failedPreview?.key === previewModelKey && failedPreview.src === pet.previewImage)
      ? pet.previewImage
      : undefined;
  const staticPreviewSrc = localCapturedPreviewSrc ?? persistedPreviewSrc;
  const detailRole = pet.details?.role?.trim() || "";
  const detailPersonality = pet.details?.personality?.trim() || pet.description?.trim() || "尚未填写角色介绍";
  const detailScenes = Array.isArray(pet.details?.scenes) ? pet.details.scenes : [];
  const voiceReadiness = getVoiceReadiness(voiceModelSettings);
  const voiceConnected = Boolean(voiceModelSettings?.connected);

  useEffect(() => {
    setVoiceResult(undefined);
    morePopoverRef.current?.hidePopover?.();
  }, [pet.id]);

  useEffect(() => {
    const popover = morePopoverRef.current;
    if (!popover) return;
    const handleToggle = (event: Event): void => {
      const toggleEvent = event as ToggleEvent;
      const open = toggleEvent.newState === "open";
      setMoreMenuOpen(open);
      if (open && !CSS.supports("position-area", "block-end")) {
        const rect = moreTriggerRef.current?.getBoundingClientRect();
        if (rect) {
          popover.style.top = `${Math.round(rect.bottom + 8)}px`;
          popover.style.left = `${Math.max(12, Math.round(rect.right - 172))}px`;
        }
      }
    };
    popover.addEventListener("toggle", handleToggle);
    return () => popover.removeEventListener("toggle", handleToggle);
  }, []);

  const closeMoreMenu = (): void => {
    morePopoverRef.current?.hidePopover?.();
  };

  const handleMoreMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not([disabled])"));
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home"
      ? 0
      : event.key === "End"
        ? items.length - 1
        : (current + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
    event.preventDefault();
    items[next]?.focus();
  };

  const toggleVoiceModel = async (): Promise<void> => {
    if (voiceReadiness.issue) {
      setVoiceNotice({
        title: "声音模型配置不完整",
        message: `${voiceReadiness.issue.summary}。${voiceReadiness.issue.guidance}`,
        showSettingsAction: true
      });
      return;
    }

    const draft: LocalPetVoiceModelDraft | undefined = buildVoiceDraft(
      pet.id,
      voiceModelSettings,
      true,
      false
    );

    if (!draft) {
      setVoiceNotice({
        title: "声音模型配置不完整",
        message: "请前往“编辑 → 语音系统 → 声音模型”检查运行环境、模型文件、参考音频和参考文本。",
        showSettingsAction: true
      });
      return;
    }

    setVoiceConnecting(true);

    try {
      if (voiceModelSettings?.connected) {
        await window.desktopPet?.petConfig.disconnectVoiceModel(pet.id);
        const saveResult = await window.desktopPet?.petConfig.saveVoiceModel({
          ...draft,
          connected: false,
          enabled: false
        });

        setVoiceResult(saveResult);

        if (saveResult && !saveResult.ok) {
          setVoiceNotice({
            title: "声音模型设置未保存",
            message: saveResult.message,
            showSettingsAction: true
          });
        }

        if (saveResult?.ok) {
          await onVoiceConnected?.();
        }
        return;
      }

      const connectionResult = await window.desktopPet?.petConfig.testVoiceModelConnection(draft);

      if (!connectionResult?.ok) {
        setVoiceNotice({
          title: "声音模型连接失败",
          message: connectionResult?.message ?? "本地声音服务没有成功连接，请检查声音模型设置。",
          showSettingsAction: true
        });
        return;
      }

      const saveResult = await window.desktopPet?.petConfig.saveVoiceModel({
        ...draft,
        connected: true,
        enabled: true
      });

      setVoiceResult(saveResult);

      if (saveResult && !saveResult.ok) {
        setVoiceNotice({
          title: "声音模型设置未保存",
          message: saveResult.message,
          showSettingsAction: true
        });
      }

      if (saveResult?.ok) {
        await onVoiceConnected?.();
      }
    } catch {
      setVoiceNotice({
        title: "声音模型暂时不可用",
        message: "声音功能运行时发生异常。请前往“编辑 → 语音系统 → 声音模型”检查配置后重试。",
        showSettingsAction: true
      });
    } finally {
      setVoiceConnecting(false);
    }
  };

  const stageStatus = !hasModel
    ? { label: "待导入模型", tone: "warn" }
    : isActive && petWindowState.visible
      ? { label: "桌面运行中", tone: "online" }
      : undefined;

  const voiceToggleReady = voiceConnected || voiceReadiness.ready;

  const handleNeutralPreviewSnapshot = (dataUrl: string): void => {
    const targetPetId = pet.id;
    const targetModelPath = pet.modelPath;
    const targetPreviewKey = previewModelKey;

    setCapturedPreview({ key: targetPreviewKey, src: dataUrl });

    if (persistedPreviewKeyRef.current === targetPreviewKey) {
      return;
    }

    persistedPreviewKeyRef.current = targetPreviewKey;
    void window.desktopPet?.petConfig
      .saveLive2DPreviewSnapshot({
        petId: targetPetId,
        modelPath: targetModelPath,
        dataUrl
      })
      .then((result) => {
        if (result?.ok && result.previewImage) {
          onPreviewImageCached?.(targetPetId, targetModelPath, result.previewImage);
        } else if (persistedPreviewKeyRef.current === targetPreviewKey) {
          persistedPreviewKeyRef.current = undefined;
        }
      })
      .catch(() => {
        if (persistedPreviewKeyRef.current === targetPreviewKey) {
          persistedPreviewKeyRef.current = undefined;
        }
      });
  };

  return (
    <section className="stagePane" aria-label="桌宠显示">
      <div className="stageToolbar">
        <div className="stageIdentity">
          <h2>{pet.name}</h2>
          {stageStatus ? (
            <span className={`stageStatusPill ${stageStatus.tone}`}>
              <span className="stageStatusDot" aria-hidden="true" />
              {stageStatus.label}
            </span>
          ) : null}
        </div>
        <div className="toolbarActions">
          <button
            ref={moreTriggerRef}
            id={moreTriggerId}
            className="iconButton stageMoreTrigger"
            type="button"
            title="更多操作"
            aria-label="更多操作"
            aria-haspopup="menu"
            aria-expanded={moreMenuOpen}
            style={{ anchorName: moreAnchorName } as CSSProperties}
            {...({ popovertarget: moreMenuId } as Record<string, string>)}
          >
            <Ellipsis size={17} />
          </button>
          <div
            ref={morePopoverRef}
            id={moreMenuId}
            className="stageMorePopover"
            style={{ positionAnchor: moreAnchorName } as CSSProperties}
            {...({ popover: "auto" } as Record<string, string>)}
          >
            <div
              className="stageMoreMenu"
              role="menu"
              aria-labelledby={moreTriggerId}
              onKeyDown={handleMoreMenuKeyDown}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeMoreMenu();
                  onEditPet("live2d");
                }}
              >
                <FolderOpen size={15} />
                <span>更换模型</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeMoreMenu();
                  onEditPet("voiceReply");
                }}
              >
                <Volume2 size={15} />
                <span>声音模型配置</span>
              </button>
              <hr />
              <button
                type="button"
                role="menuitem"
                className="dangerItem"
                onClick={() => {
                  closeMoreMenu();
                  void onDeletePet();
                }}
              >
                <Trash2 size={15} />
                <span>删除桌宠</span>
              </button>
            </div>
          </div>
          <button
            className="iconButton"
            type="button"
            title="收起预览"
            aria-label="收起预览"
            onClick={onCloseDetails}
          >
            <X size={17} />
          </button>
        </div>
      </div>

      <div className={`stageSurface theme-${uiTheme}`} style={customThemeStyle}>
        {hasModel ? (
          <div className="stageLive2dPreview" aria-label={`${pet.name} Live2D 正面预览`}>
            {staticPreviewSrc ? (
              <img
                className="stageLive2dPreviewImage"
                src={staticPreviewSrc}
                alt=""
                draggable={false}
                onError={() => {
                  if (staticPreviewSrc === pet.previewImage) {
                    setFailedPreview({ key: previewModelKey, src: staticPreviewSrc });
                  } else {
                    setCapturedPreview((current) =>
                      current?.key === previewModelKey ? undefined : current
                    );
                  }
                }}
              />
            ) : (
              <Live2DCanvas
                key={previewModelKey}
                modelPath={pet.modelPath}
                fallbackText={pet.avatar ?? pet.name.slice(0, 2).toUpperCase()}
                expressions={pet.expressions}
                expressionEffects={pet.expressionEffects}
                neutralPreview
                fitMode="previewContain"
                onNeutralPreviewSnapshot={handleNeutralPreviewSnapshot}
              />
            )}
          </div>
        ) : (
          <div className="stageModelPlaceholder" aria-label={`${pet.name} 尚未导入 Live2D 模型`}>
            <span className="stageModelAvatar">
              {pet.avatarImage ? <img src={pet.avatarImage} alt="" /> : <span>{pet.avatar ?? pet.name.slice(0, 2).toUpperCase()}</span>}
            </span>
            <strong>待导入 Live2D 模型</strong>
            <small>进入编辑器选择模型文件夹后即可启用桌宠。</small>
          </div>
        )}
      </div>

      <div className="stageActions">
        <div className="stagePrimaryActions">
          <button
            className={isActive ? "primaryAction danger" : "primaryAction"}
            type="button"
            onClick={() => void (hasModel ? (isActive ? onDeactivate() : onActivate()) : onEditPet("live2d"))}
          >
            {isActive ? <Pause size={16} /> : hasModel ? <Play size={16} /> : <Pencil size={16} />}
            {isActive ? "关闭桌宠" : hasModel ? "启用桌宠" : "导入模型"}
          </button>
          <button className="secondaryAction" type="button" onClick={() => onEditPet()}>
            <Pencil size={15} />
            编辑
          </button>
          <button className="secondaryAction memoryStageAction" type="button" onClick={onOpenMemoryBook}>
            <BookHeart size={15} />
            记忆书
          </button>
        </div>

        <button
          type="button"
          className={`stageVoiceToggle${voiceConnected ? " connected" : voiceReadiness.ready ? " ready" : " unconfigured"}`}
          disabled={voiceConnecting}
          aria-pressed={voiceToggleReady ? voiceConnected : undefined}
          title={
            voiceConnecting
              ? "正在连接本地声音模型"
              : voiceConnected
                ? "点击关闭语音回复"
                : voiceReadiness.ready
                  ? "点击开启本地语音模型"
                  : "尚未配置本地声音模型，点击查看说明"
          }
          onClick={() => void toggleVoiceModel()}
        >
          <Volume2 size={14} aria-hidden="true" />
          <span className="stageVoiceToggleLabel">
            {voiceConnecting ? "连接中…" : voiceToggleReady ? "语音" : "未配语音"}
          </span>
          {voiceToggleReady ? (
            <span className={`stageVoiceSwitchTrack${voiceConnected ? " on" : ""}`} aria-hidden="true">
              <span className="stageVoiceSwitchThumb" />
            </span>
          ) : null}
        </button>
      </div>

      {voiceResult ? (
        <div className={`stageVoiceFeedback ${voiceResult.ok ? "ok" : "error"}`} role="status">
          {voiceResult.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
          <span>{voiceResult.message}</span>
        </div>
      ) : null}

      <div className="petInfoPanel" aria-label={`${pet.name} 详细信息`}>
        <div className="infoHeader">
          <Sparkles size={14} aria-hidden="true" />
          <h3>关于 {pet.name}</h3>
          <button
            type="button"
            className={`infoThemeButton theme-${uiTheme}`}
            style={customThemeStyle}
            title="点击切换外观与主题"
            onClick={() => onEditPet("themeStyle")}
          >
            <Palette size={13} aria-hidden="true" />
            <span>{uiThemeLabel}</span>
            <ChevronRight size={13} aria-hidden="true" />
          </button>
        </div>
        {detailRole && detailRole !== detailPersonality ? (
          <p className="infoRoleLine">{detailRole}</p>
        ) : null}
        <p className="infoText">{detailPersonality}</p>
        {detailScenes.length ? (
          <div className="sceneList" aria-label="适合场景">
            {detailScenes.map((scene) => (
              <span className="scenePill" key={scene}>
                {scene}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      {voiceNotice ? (
        <div className="stageNoticeBackdrop" role="presentation">
          <div className="stageNoticeDialog" role="dialog" aria-modal="true" aria-label={voiceNotice.title}>
            <span className="stageNoticeIcon" aria-hidden="true">
              <Volume2 size={21} />
            </span>
            <div className="stageNoticeCopy">
              <h3>{voiceNotice.title}</h3>
              <p>{voiceNotice.message}</p>
            </div>
            <div className="stageNoticeActions">
              <button className="secondaryAction" type="button" onClick={() => setVoiceNotice(undefined)}>
                知道了
              </button>
              {voiceNotice.showSettingsAction ? (
                <button className="primaryAction" type="button" onClick={() => onEditPet("voiceReply")}>
                  去声音模型设置
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
