import { ArrowLeft, Archive, Bot, ChevronRight, KeyRound, Lock, MessagesSquare, Palette, Smile, Volume2 } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { PetDefinition } from "../../../shared/types/pet";
import { UnsavedChangesDialog } from "./EditorShared";
import { BasicPanel } from "./BasicPanel";
import {
  aiSubTabs,
  dialogueSubTabs,
  editorTabs,
  interactionSubTabs,
  moodEditorTab,
  type ActiveEditorPanel
} from "./editorNavigation";

const AiPanel = lazy(async () => ({ default: (await import("./AiPanel")).AiPanel }));
const EventLinesPanel = lazy(async () => ({ default: (await import("./EventLinesPanel")).EventLinesPanel }));
const ExpressionPanel = lazy(async () => ({ default: (await import("./ExpressionPanel")).ExpressionPanel }));
const PersonaPanel = lazy(async () => ({ default: (await import("./PersonaPanel")).PersonaPanel }));
const ThemePanel = lazy(async () => ({ default: (await import("./ThemePanel")).ThemePanel }));
const QuickActionsPanel = lazy(async () => ({ default: (await import("./QuickActionsPanel")).QuickActionsPanel }));
const VoiceInputPanel = lazy(async () => ({ default: (await import("./VoiceInputPanel")).VoiceInputPanel }));
const MoodPanel = lazy(async () => ({ default: (await import("./MoodPanel")).MoodPanel }));
const PresetVoicePanel = lazy(async () => ({ default: (await import("./PresetVoicePanel")).PresetVoicePanel }));
const VisionPanel = lazy(async () => ({ default: (await import("./VisionPanel")).VisionPanel }));
const Live2DPanel = lazy(async () => ({ default: (await import("./Live2DPanel")).Live2DPanel }));
const VoicePanel = lazy(async () => ({ default: (await import("./VoicePanel")).VoicePanel }));
const PetPackageExportDialog = lazy(async () => ({ default: (await import("../PetPackage/PetPackageExportDialog")).PetPackageExportDialog }));

interface PetEditorProps {
  pets: PetDefinition[];
  selectedPetId: string;
  initialPanel?: ActiveEditorPanel;
  onSavedPet?: (pet: PetDefinition) => void;
  onBack?: () => void;
}

type PendingNavigation = ActiveEditorPanel | "back";

export function PetEditor({
  pets,
  selectedPetId,
  initialPanel = "basic",
  onSavedPet,
  onBack
}: PetEditorProps): JSX.Element | null {
  const MoodIcon = moodEditorTab.icon;
  const [activePanel, setActivePanel] = useState<ActiveEditorPanel>(
    initialPanel === "vision" ? "aiConfig" : initialPanel
  );
  const [aiExpanded, setAiExpanded] = useState(true);
  const [dialogueExpanded, setDialogueExpanded] = useState(true);
  const [interactionExpanded, setInteractionExpanded] = useState(true);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [pendingPanel, setPendingPanel] = useState<PendingNavigation | undefined>();
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [llmReady, setLlmReady] = useState(false);
  const initialVisionPanelRef = useRef(initialPanel === "vision");
  const selectedPet = useMemo(() => {
    return pets.find((pet) => pet.id === selectedPetId) ?? pets[0];
  }, [pets, selectedPetId]);
  const activePanelLabel = useMemo(() => {
    return (
      editorTabs.find((tab) => tab.id === activePanel)?.label ??
      aiSubTabs.find((tab) => tab.id === activePanel)?.label ??
      dialogueSubTabs.find((tab) => tab.id === activePanel)?.label ??
      interactionSubTabs.find((tab) => tab.id === activePanel)?.label ??
      (activePanel === "mood" ? moodEditorTab.label : undefined) ??
      "基础信息"
    );
  }, [activePanel]);

  useEffect(() => {
    setHasUnsavedChanges(false);
    setPendingPanel(undefined);
  }, [selectedPetId]);

  useEffect(() => {
    let disposed = false;
    const refreshLlmState = async (): Promise<void> => {
      try {
        const summary = await window.desktopPet?.aiSettings.get(selectedPetId);
        if (!disposed) {
          setLlmReady(Boolean(summary?.hasApiKey && summary.baseUrl.trim() && summary.model.trim()));
        }
      } catch {
        if (!disposed) setLlmReady(false);
      }
    };
    void refreshLlmState();
    const unsubscribe = window.desktopPet?.petConfig.onChanged(() => { void refreshLlmState(); });
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, [selectedPetId]);

  useEffect(() => {
    if (activePanel === "vision" && !llmReady) {
      setActivePanel("aiConfig");
      return;
    }
    if (llmReady && initialVisionPanelRef.current && activePanel === "aiConfig") {
      initialVisionPanelRef.current = false;
      setActivePanel("vision");
    }
  }, [activePanel, llmReady]);

  const changePanel = (nextPanel: ActiveEditorPanel): void => {
    if (nextPanel === "vision" && !llmReady) {
      setActivePanel("aiConfig");
      return;
    }
    if (nextPanel === activePanel) {
      return;
    }

    if (hasUnsavedChanges) {
      setPendingPanel(nextPanel);
      return;
    }

    setActivePanel(nextPanel);
  };

  const changeGroupedPanel = (
    nextPanel: ActiveEditorPanel,
    setExpanded: Dispatch<SetStateAction<boolean>>
  ): void => {
    if (nextPanel !== activePanel && hasUnsavedChanges) {
      setPendingPanel(nextPanel);
      return;
    }

    setExpanded((expanded) => !expanded);
    changePanel(nextPanel);
  };

  const confirmPanelChange = (): void => {
    if (!pendingPanel) {
      return;
    }

    setHasUnsavedChanges(false);

    if (pendingPanel === "back") {
      setPendingPanel(undefined);
      onBack?.();
      return;
    }

    setActivePanel(pendingPanel);
    setPendingPanel(undefined);
  };

  const requestBack = (): void => {
    if (!onBack) {
      return;
    }

    if (hasUnsavedChanges) {
      setPendingPanel("back");
      return;
    }

    onBack();
  };

  if (!selectedPet) {
    return null;
  }

  const exportDisabledReason = selectedPet.id === "new-pet"
    ? "请先保存桌宠"
    : hasUnsavedChanges
      ? "请先保存当前修改再导出"
      : !selectedPet.modelPath
        ? "请先导入 Live2D 模型"
        : undefined;

  return (
    <section className="pageShell editorShell" aria-label="桌宠设置">
      <div className="pageHeader editorPageHeader">
        <div className="editorHeaderNav" aria-label="设置导航提示">
          {onBack ? (
            <button className="editorBackButton" type="button" onClick={requestBack} aria-label="返回选择器">
              <ArrowLeft size={17} />
            </button>
          ) : null}
          <span className="editorHeaderCopy">
            <strong>桌宠设置</strong>
          </span>
        </div>

        <div className="editorPetIdentity" aria-label="当前编辑桌宠">
          <span className="editorPetAvatar" aria-hidden="true">
            {selectedPet.avatarImage ? (
              <img src={selectedPet.avatarImage} alt="" />
            ) : (
              <span>{selectedPet.avatar || selectedPet.name.slice(0, 2).toUpperCase() || "新"}</span>
            )}
          </span>
          <span className="editorPetTitle">
            <small className={hasUnsavedChanges ? "unsaved" : undefined}>
              {hasUnsavedChanges ? "有未保存修改" : selectedPet.id === "new-pet" ? "正在创建" : "正在编辑"}
            </small>
            <strong>{selectedPet.name || "新建桌宠"}</strong>
          </span>
        </div>

        <div className="editorHeaderActions">
          <button className="editorExportButton" type="button" disabled={Boolean(exportDisabledReason)} title={exportDisabledReason} onClick={() => setExportDialogOpen(true)}>
            <Archive size={16} />
            导出桌宠
          </button>
        </div>
      </div>

      <div className="editorLayout">
        <aside className="editorTabs" aria-label="编辑分类">
          {editorTabs.map((tab) => {
            const Icon = tab.icon;

            return (
              <button
                className={activePanel === tab.id ? "editorTab active" : "editorTab"}
                type="button"
                key={tab.id}
                onClick={() => changePanel(tab.id)}
              >
                <Icon size={18} />
                <span>{tab.label}</span>
              </button>
            );
          })}
          <button
            className={
              ["interaction", ...interactionSubTabs.map((tab) => tab.id)].includes(activePanel)
                ? "editorTab editorTabGroup active"
                : "editorTab editorTabGroup"
            }
            type="button"
            onClick={() => changeGroupedPanel("themeStyle", setInteractionExpanded)}
          >
            <Palette size={18} />
            <span>交互面板</span>
            <ChevronRight className={interactionExpanded ? "editorTabArrow expanded" : "editorTabArrow"} size={17} />
          </button>
          {interactionExpanded ? (
            <div className="editorSubTabs" aria-label="交互面板子栏目">
              {interactionSubTabs.map((tab) => {
                const Icon = tab.icon;

                return (
                  <button
                    className={activePanel === tab.id ? "editorSubTab active" : "editorSubTab"}
                    type="button"
                    key={tab.id}
                    onClick={() => changePanel(tab.id)}
                  >
                    <Icon size={16} />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
          <button
            className={["ai", ...aiSubTabs.map((tab) => tab.id)].includes(activePanel) ? "editorTab editorTabGroup active" : "editorTab editorTabGroup"}
            type="button"
            onClick={() => changeGroupedPanel("aiConfig", setAiExpanded)}
          >
            <Bot size={18} />
            <span>AI设置</span>
            <ChevronRight className={aiExpanded ? "editorTabArrow expanded" : "editorTabArrow"} size={17} />
          </button>
          {aiExpanded ? (
            <div className="editorSubTabs" aria-label="AI 设置子栏目">
              {aiSubTabs.map((tab) => {
                const Icon = tab.icon;
                const locked = tab.id === "vision" && !llmReady;

                return (
                  <button
                    className={[activePanel === tab.id ? "editorSubTab active" : "editorSubTab", locked ? "locked" : ""].filter(Boolean).join(" ")}
                    type="button"
                    key={tab.id}
                    disabled={locked}
                    aria-disabled={locked}
                    title={locked ? "请先在“AI 服务”中保存有效连接" : undefined}
                    onClick={() => changePanel(tab.id)}
                  >
                    <Icon size={16} />
                    <span>{tab.label}</span>
                    {locked ? <Lock size={12} aria-hidden="true" /> : null}
                  </button>
                );
              })}
            </div>
          ) : null}
          <button
            className={["dialogue", ...dialogueSubTabs.map((tab) => tab.id)].includes(activePanel) ? "editorTab editorTabGroup active" : "editorTab editorTabGroup"}
            type="button"
            onClick={() => changeGroupedPanel("voiceInput", setDialogueExpanded)}
          >
            <MessagesSquare size={18} />
            <span>语音系统</span>
            <ChevronRight className={dialogueExpanded ? "editorTabArrow expanded" : "editorTabArrow"} size={17} />
          </button>
          {dialogueExpanded ? (
            <div className="editorSubTabs" aria-label="语音系统子栏目">
              {dialogueSubTabs.map((tab) => {
                const Icon = tab.icon;

                return (
                  <button
                    className={activePanel === tab.id ? "editorSubTab active" : "editorSubTab"}
                    type="button"
                    key={tab.id}
                    onClick={() => changePanel(tab.id)}
                  >
                    <Icon size={16} />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
          <button className={activePanel === "mood" ? "editorTab active" : "editorTab"} type="button" onClick={() => changePanel("mood")}>
            <MoodIcon size={18} /><span>{moodEditorTab.label}</span>
          </button>
        </aside>

        <div className="editorContent">
          <Suspense
            key={activePanel}
            fallback={<div className="editorPanel" role="status" aria-live="polite"><p>正在加载{activePanelLabel}…</p></div>}
          >
            {activePanel === "basic" ? (
              <BasicPanel pet={selectedPet} onSavedPet={onSavedPet} onDirtyChange={setHasUnsavedChanges} />
            ) : null}
            {activePanel === "themeStyle" ? (
              <ThemePanel pet={selectedPet} onSavedPet={onSavedPet} onDirtyChange={setHasUnsavedChanges} />
            ) : null}
            {activePanel === "quickActions" ? (
              <QuickActionsPanel pet={selectedPet} onSavedPet={onSavedPet} onDirtyChange={setHasUnsavedChanges} />
            ) : null}
            {activePanel === "live2d" ? (
              <Live2DPanel pet={selectedPet} onSavedPet={onSavedPet} onDirtyChange={setHasUnsavedChanges} />
            ) : null}
            {activePanel === "expressions" ? (
              <ExpressionPanel
                pet={selectedPet}
                onSavedPet={onSavedPet}
                onDirtyChange={setHasUnsavedChanges}
              />
            ) : null}
            {activePanel === "events" ? (
              <EventLinesPanel
                pet={selectedPet}
                onSavedPet={onSavedPet}
                onDirtyChange={setHasUnsavedChanges}
              />
            ) : null}
            {activePanel === "persona" ? (
              <PersonaPanel pet={selectedPet} onSavedPet={onSavedPet} onDirtyChange={setHasUnsavedChanges} />
            ) : null}
            {activePanel === "aiConfig" ? <AiPanel pet={selectedPet} onDirtyChange={setHasUnsavedChanges} /> : null}
            {activePanel === "vision" ? (
              <VisionPanel pet={selectedPet} onSavedPet={onSavedPet} onDirtyChange={setHasUnsavedChanges} />
            ) : null}
            {activePanel === "voiceInput" ? (
              <VoiceInputPanel pet={selectedPet} onSavedPet={onSavedPet} onDirtyChange={setHasUnsavedChanges} />
            ) : null}
            {activePanel === "voiceReply" ? (
              <VoicePanel pet={selectedPet} onSavedPet={onSavedPet} onDirtyChange={setHasUnsavedChanges} />
            ) : null}
            {activePanel === "presetVoice" ? (
              <PresetVoicePanel pet={selectedPet} onDirtyChange={setHasUnsavedChanges} />
            ) : null}
            {activePanel === "mood" ? (
              <MoodPanel
                pet={selectedPet}
                onSavedPet={onSavedPet}
                onDirtyChange={setHasUnsavedChanges}
                onOpenPresetVoice={() => changePanel("presetVoice")}
              />
            ) : null}
          </Suspense>
        </div>
        <div className="editorCanvasOverlayHost" id="editor-canvas-overlay" />
      </div>

      {pendingPanel ? (
        <UnsavedChangesDialog onCancel={() => setPendingPanel(undefined)} onConfirm={confirmPanelChange} />
      ) : null}
      {exportDialogOpen ? (
        <Suspense fallback={<div className="unsavedOverlay" role="status" aria-live="polite"><div className="unsavedDialog">正在打开导出…</div></div>}>
          <PetPackageExportDialog pet={selectedPet} onClose={() => setExportDialogOpen(false)} />
        </Suspense>
      ) : null}
    </section>
  );
}
