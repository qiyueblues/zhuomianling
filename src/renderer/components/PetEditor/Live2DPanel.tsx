import { CheckCircle2, FileJson, FolderOpen, ChevronRight, RotateCcw, Smile, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { PetDefinition } from "../../../shared/types/pet";
import type { Live2DFolderScanResult, Live2DImportedSource, Live2DResourceCheck } from "../../../shared/types/live2dImport";
import { Live2DCanvas, type Live2DPreviewAction } from "../../live2d/Live2DCanvas";
import { PanelSaveActions } from "./EditorShared";

export function Live2DPanel({
  pet,
  onSavedPet,
  onDirtyChange
}: {
  pet: PetDefinition;
  onSavedPet?: (pet: PetDefinition) => void;
  onDirtyChange: (dirty: boolean) => void;
}): JSX.Element {
  const hasModel = Boolean(pet.modelPath);
  const modelFileName = pet.modelPath.split("/").at(-1) ?? pet.modelPath;
  const [scanResult, setScanResult] = useState<Live2DFolderScanResult | undefined>();
  const [saving, setSaving] = useState(false);
  const [generatingEntry, setGeneratingEntry] = useState(false);
  const [draggingLive2DFolder, setDraggingLive2DFolder] = useState(false);
  const [selectingLive2DFolder, setSelectingLive2DFolder] = useState(!hasModel);
  const [resultMessage, setResultMessage] = useState<{ ok: boolean; message: string } | undefined>();
  const [saveResultMessage, setSaveResultMessage] = useState<{ ok: boolean; message: string } | undefined>();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewSources, setPreviewSources] = useState<Live2DImportedSource[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewMessage, setPreviewMessage] = useState<string>();
  const [previewAction, setPreviewAction] = useState<Live2DPreviewAction | undefined>();
  const [activePreviewId, setActivePreviewId] = useState<string>();
  const [previewCanvasKey, setPreviewCanvasKey] = useState(0);
  const [previewModelPath, setPreviewModelPath] = useState<string>();
  const [previewMode, setPreviewMode] = useState<"saved" | "candidate">("saved");
  const [previewKindFilter, setPreviewKindFilter] = useState<"all" | "motion" | "expression">("all");
  const [autoPreviewPetId, setAutoPreviewPetId] = useState<string>();
  const selectedFolderPath = scanResult?.folderPath;
  const canImport = Boolean(scanResult?.ok && selectedFolderPath && pet.id !== "new-pet");
  const saveStepReady = canImport;
  const summaryTextureCount = scanResult?.textureCount ?? pet.live2dSettings?.textureCount;
  const summaryMotionCount = scanResult?.motionCount ?? pet.live2dSettings?.motionCount;
  const summaryExpressionCount = scanResult?.expressionCount ?? pet.live2dSettings?.expressionCount;
  const formatLive2DCount = (count?: number): string => (typeof count === "number" ? `${count} 个` : "未统计");
  const summaryEntryName = scanResult?.entryFileName ?? pet.live2dSettings?.entryFileName ?? modelFileName;
  const shouldShowImportFlow = selectingLive2DFolder || !hasModel || Boolean(scanResult && !scanResult.ok);
  const resourceReady = shouldShowImportFlow ? Boolean(scanResult?.ok) : scanResult ? scanResult.ok : hasModel;
  const shouldShowDetailedChecks = Boolean(scanResult);
  const resourceChecks = [
    { label: "模型入口", value: hasModel ? modelFileName : "待选择", ready: hasModel },
    { label: "Moc 文件", value: hasModel ? "已找到" : "待检查", ready: hasModel },
    { label: "贴图", value: hasModel ? formatLive2DCount(summaryTextureCount) : "待检查", ready: hasModel },
    { label: "动作", value: hasModel ? formatLive2DCount(summaryMotionCount) : "待检查", ready: hasModel },
    { label: "表情", value: hasModel ? formatLive2DCount(summaryExpressionCount) : "待检查", ready: hasModel }
  ];
  const visibleResourceChecks = scanResult?.checks ?? resourceChecks;
  const motionPreviewItems = previewSources
    .filter((source) => source.kind === "motion")
    .map((source, index, sources) => ({
      ...source,
      index: sources.slice(0, index).filter((item) => item.name === source.name).length
    }));
  const expressionPreviewItems = previewSources.filter((source) => source.kind === "expression");
  const showPreviewKindFilter = motionPreviewItems.length > 0 && expressionPreviewItems.length > 0;
  const showMotionGroup = !showPreviewKindFilter || previewKindFilter !== "expression";
  const showExpressionGroup = !showPreviewKindFilter || previewKindFilter !== "motion";

  const ensureCanSelectLive2DFolder = (): boolean => {
    if (pet.id === "new-pet") {
      setResultMessage({
        ok: false,
        message: "请先在基础信息里保存桌宠，再导入 Live2D 模型。"
      });
      return false;
    }

    return true;
  };

  const applyLive2DScanResult = (nextScanResult: Live2DFolderScanResult): void => {
    onDirtyChange(nextScanResult.ok);
    setScanResult(nextScanResult);
    setSelectingLive2DFolder(true);
    setSaveResultMessage(undefined);
    setResultMessage({
      ok: nextScanResult.ok,
      message: nextScanResult.message
    });

    if (nextScanResult.ok && nextScanResult.folderPath) {
      void openLive2DPreview({ mode: "candidate", folderPath: nextScanResult.folderPath });
    } else {
      setPreviewOpen(false);
      setPreviewModelPath(undefined);
      setPreviewSources([]);
    }
  };

  const pickLive2DFolder = async (): Promise<void> => {
    if (!ensureCanSelectLive2DFolder()) {
      return;
    }

    const nextScanResult = await window.desktopPet?.live2dImport.selectFolder();

    if (!nextScanResult || nextScanResult.canceled) {
      return;
    }

    applyLive2DScanResult(nextScanResult);
  };

  const validateDroppedLive2DFolder = async (folderPath: string): Promise<void> => {
    if (!folderPath) {
      setResultMessage({
        ok: false,
        message: "没有读取到拖入文件夹路径，请使用“选择文件夹”。"
      });
      return;
    }

    const nextScanResult = await window.desktopPet?.live2dImport.validateFolder(folderPath);

    if (nextScanResult) {
      applyLive2DScanResult(nextScanResult);
    }
  };

  const handleLive2DDrop = (event: React.DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    setDraggingLive2DFolder(false);

    if (!ensureCanSelectLive2DFolder()) {
      return;
    }

    const droppedFile = event.dataTransfer.files[0];
    const droppedPath = droppedFile
      ? window.desktopPet?.live2dImport.getDroppedFolderPath(droppedFile)
      : undefined;

    void validateDroppedLive2DFolder(droppedPath ?? "");
  };

  const saveLive2DModel = async (): Promise<void> => {
    if (!selectedFolderPath) {
      setResultMessage({
        ok: false,
        message: "请先选择 Live2D 模型文件夹。"
      });
      return;
    }

    setSaving(true);
    setSaveResultMessage(undefined);

    try {
      const importResult = await window.desktopPet?.live2dImport.importModel({
        petId: pet.id,
        sourceFolderPath: selectedFolderPath
      });

      if (!importResult) {
        return;
      }

      const nextSaveResultMessage = {
        ok: importResult.ok,
        message: importResult.message
      };

      setResultMessage(nextSaveResultMessage);
      setSaveResultMessage(nextSaveResultMessage);

      if (importResult.scan) {
        setScanResult(importResult.scan);
      }

      if (importResult.ok && importResult.pet) {
        onDirtyChange(false);
        setSelectingLive2DFolder(false);
        onSavedPet?.(importResult.pet);
        await openLive2DPreview({ mode: "saved", pet: importResult.pet });
      }
    } finally {
      setSaving(false);
    }
  };

  const generateLive2DEntry = async (): Promise<void> => {
    if (!selectedFolderPath) {
      setResultMessage({
        ok: false,
        message: "请先选择 Live2D 模型文件夹。"
      });
      return;
    }

    setGeneratingEntry(true);
    setSaveResultMessage(undefined);

    try {
      const generateResult = await window.desktopPet?.live2dImport.generateEntry(selectedFolderPath);

      if (!generateResult) {
        return;
      }

      if (generateResult.scan) {
        onDirtyChange(generateResult.scan.ok);
        setScanResult(generateResult.scan);

        if (generateResult.scan.ok && generateResult.scan.folderPath) {
          await openLive2DPreview({ mode: "candidate", folderPath: generateResult.scan.folderPath });
        }
      }

      setResultMessage({
        ok: generateResult.ok,
        message: generateResult.message
      });
    } finally {
      setGeneratingEntry(false);
    }
  };

  async function openLive2DPreview(
    options:
      | { mode: "saved"; pet?: PetDefinition }
      | { mode: "candidate"; folderPath: string } = { mode: "saved", pet }
  ): Promise<void> {
    const targetPet = options.mode === "saved" ? options.pet ?? pet : undefined;

    if (options.mode === "saved" && !targetPet?.modelPath) {
      setPreviewMessage("当前桌宠还没有导入 Live2D 模型。");
      return;
    }

    setPreviewOpen(true);
    setPreviewLoading(true);
    setPreviewMessage(undefined);
    setPreviewAction(undefined);
    setActivePreviewId(undefined);
    setPreviewKindFilter("all");
    setPreviewCanvasKey((currentKey) => currentKey + 1);
    setPreviewMode(options.mode);

    try {
      if (options.mode === "candidate") {
        const previewResult = await window.desktopPet?.live2dImport.createPreviewModel(options.folderPath);

        if (!previewResult?.ok || !previewResult.modelPath) {
          setPreviewModelPath(undefined);
          setPreviewSources([]);
          setPreviewMessage(previewResult?.message ?? "当前选择的模型无法预览。");
          return;
        }

        setPreviewModelPath(previewResult.modelPath);
        const result = await window.desktopPet?.live2dImport.scanPreviewSources(options.folderPath);

        setPreviewSources(result?.sources ?? []);
        setPreviewMessage(result?.message ?? "候选模型扫描完成。");
        return;
      }

      setPreviewModelPath(targetPet?.modelPath);
      const result = targetPet ? await window.desktopPet?.live2dImport.scanImportedSources(targetPet.id) : undefined;

      setPreviewSources(result?.sources ?? []);
      setPreviewMessage(result?.message ?? "扫描完成。");
    } catch {
      setPreviewSources([]);
      setPreviewMessage("扫描动作和表情失败，请确认模型入口声明完整。");
    } finally {
      setPreviewLoading(false);
    }
  }

  useEffect(() => {
    if (!pet.modelPath || selectingLive2DFolder || previewOpen || autoPreviewPetId === pet.id) {
      return;
    }

    setAutoPreviewPetId(pet.id);
    void openLive2DPreview({ mode: "saved", pet });
  }, [autoPreviewPetId, pet, previewOpen, selectingLive2DFolder]);

  const playPreviewExpression = (source: Live2DImportedSource): void => {
    const id = Date.now();

    setActivePreviewId(`expression-${source.name}-${source.file}`);
    setPreviewAction({
      id,
      kind: "expression",
      name: source.name
    });
  };

  const playPreviewMotion = (source: Live2DImportedSource, index: number): void => {
    const id = Date.now();

    setActivePreviewId(`motion-${source.name}-${source.file}-${index}`);
    setPreviewAction({
      id,
      kind: "motion",
      group: source.name,
      index
    });
  };

  const resetLive2DPreview = (): void => {
    const id = Date.now();

    setActivePreviewId(undefined);
    setPreviewAction({
      id,
      kind: "reset"
    });
  };

  const returnToImportedModel = (): void => {
    setSelectingLive2DFolder(false);
    setScanResult(undefined);
    setResultMessage(undefined);
    setSaveResultMessage(undefined);
    setDraggingLive2DFolder(false);
    setPreviewOpen(false);
    setPreviewModelPath(undefined);
    setPreviewSources([]);
    onDirtyChange(false);
  };

  const startSelectingLive2DFolder = (): void => {
    setSelectingLive2DFolder(true);
    setScanResult(undefined);
    setResultMessage(undefined);
    setSaveResultMessage(undefined);
    setDraggingLive2DFolder(false);
    setPreviewOpen(false);
    setPreviewModelPath(undefined);
    setPreviewSources([]);
    onDirtyChange(false);
  };

  const closeLive2DPreview = (): void => {
    setPreviewOpen(false);
    setPreviewAction(undefined);
    setActivePreviewId(undefined);
    setPreviewKindFilter("all");
    setPreviewModelPath(undefined);
  };

  return (
    <div className="editorPanel live2dEditorPanel">
      <div className="panelTitleRow">
        <div>
          <h2>Live2D 导入</h2>
          <p>{hasModel ? "模型已导入，可导入新模型或测试动作/表情。" : "选择模型文件夹、检查资源，再保存到当前桌宠。"}</p>
        </div>
        <span className={resourceReady ? "connectionBadge ok" : "connectionBadge wait"}>
          {resourceReady ? "资源完整" : "待导入"}
        </span>
      </div>

      {hasModel && !shouldShowImportFlow ? (
        <section className="live2dReadyCard" aria-label="已导入 Live2D 模型">
          <div className="live2dReadyHeader">
            <span className="readyIcon" aria-hidden="true">
              <CheckCircle2 size={20} />
            </span>
            <div className="live2dReadyCopy">
              <h3>Live2D 模型已导入</h3>
              <p>当前桌宠会使用这个模型入口加载 Live2D。</p>
            </div>
            <div className="live2dReadyActions">
              <button className="secondaryAction compact" type="button" onClick={startSelectingLive2DFolder}>
                <FolderOpen size={15} aria-hidden="true" />
                导入新模型
              </button>
              <button className="secondaryAction compact" type="button" onClick={() => void openLive2DPreview({ mode: "saved" })}>
                <Smile size={15} aria-hidden="true" />
                测试动作/表情
              </button>
            </div>
          </div>
          <div className="live2dSummaryGrid">
            <span>
              <strong>模型入口</strong>
              <em title={summaryEntryName}>{summaryEntryName}</em>
            </span>
            <span>
              <strong>贴图</strong>
              <em>{formatLive2DCount(summaryTextureCount)}</em>
            </span>
            <span>
              <strong>动作</strong>
              <em>{formatLive2DCount(summaryMotionCount)}</em>
            </span>
            <span>
              <strong>表情</strong>
              <em>{formatLive2DCount(summaryExpressionCount)}</em>
            </span>
          </div>
        </section>
      ) : null}

      {shouldShowImportFlow ? (
        <>
          {hasModel ? (
            <div className="live2dFlowToolbar">
              <button className="secondaryAction compact" type="button" onClick={returnToImportedModel}>
                <ChevronRight size={15} className="backChevron" aria-hidden="true" />
                返回已导入模型
              </button>
              <span>返回后会保留当前已保存模型；未保存的新选择不会生效。</span>
            </div>
          ) : null}

          <div className="importStepList" aria-label="Live2D 导入步骤">
            <span className="importStep active">
              <span className="editorStepBadge" aria-hidden="true">1</span>
              <span>选择模型文件夹</span>
            </span>
            <span className={scanResult ? "importStep active" : "importStep"}>
              <span className="editorStepBadge" aria-hidden="true">2</span>
              <span>检查模型资源</span>
            </span>
            <span className={saveStepReady ? "importStep active" : "importStep"}>
              <span className="editorStepBadge" aria-hidden="true">3</span>
              <span>保存桌宠</span>
            </span>
          </div>

          <div
            className={draggingLive2DFolder ? "importDropzone dragging" : "importDropzone"}
            onDragEnter={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setDraggingLive2DFolder(true);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              event.stopPropagation();
              event.dataTransfer.dropEffect = "copy";
            }}
            onDragLeave={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (event.currentTarget === event.target) {
                setDraggingLive2DFolder(false);
              }
            }}
            onDrop={handleLive2DDrop}
          >
            <div className="importDropzonePrimary">
              <span className="importDropzoneIcon" aria-hidden="true">
                <FolderOpen size={24} />
              </span>
              <div className="importDropzoneCopy">
                <strong>选择 Live2D 模型文件夹</strong>
                <span>{selectedFolderPath ?? "支持 .model3.json 或 Cubism 2 model.json。"}</span>
              </div>
              <button className="primaryAction" type="button" onClick={() => void pickLive2DFolder()}>
                <FolderOpen size={17} />
                选择文件夹
              </button>
            </div>

            <div className="importDropzoneMeta" aria-label="Live2D 导入要求">
              <span>
                <FileJson size={15} />
                模型入口
              </span>
              <span>
                <CheckCircle2 size={15} />
                本地复制
              </span>
              <span>
                <CheckCircle2 size={15} />
                自动检查资源
              </span>
            </div>
          </div>

          <PanelSaveActions
            onSave={() => void saveLive2DModel()}
            saving={saving}
            disabled={!canImport}
            disabledReason={
              pet.id === "new-pet"
                ? "请先保存基础信息"
                : scanResult && !scanResult.ok
                  ? "请先选择资源完整的 Live2D 文件夹"
                  : "请先选择包含 Live2D 入口文件的模型文件夹"
            }
            result={saveResultMessage}
            saved={Boolean(saveResultMessage?.ok)}
          />
        </>
      ) : null}

      {shouldShowDetailedChecks ? (
        <div className="live2dImportSection">
          <div className="sectionMiniHeader">
            <strong>资源检查</strong>
            <span>{scanResult?.message ?? (hasModel ? "模型入口已就绪" : "选择文件夹后自动检查")}</span>
            {scanResult?.ok && selectedFolderPath ? (
              <button
                className="secondaryAction compact"
                type="button"
                onClick={() => void openLive2DPreview({ mode: "candidate", folderPath: selectedFolderPath })}
              >
                <Smile size={15} />
                预览模型
              </button>
            ) : null}
          </div>
          <div className="resourceChecklist compact">
            {visibleResourceChecks.map((item) => {
              const normalizedItem = normalizeLive2DResourceCheck(item);

              return (
              <div className={normalizedItem.ready ? "resourceItem ready" : "resourceItem"} key={normalizedItem.label}>
                {normalizedItem.ready ? <CheckCircle2 size={18} /> : <FileJson size={18} />}
                <span>{item.label}</span>
                <strong>{normalizedItem.value}</strong>
                {scanResult?.needsGeneratedEntry && "status" in item && item.status === "warning" ? (
                  <button
                    className="inlineFixButton"
                    type="button"
                    disabled={generatingEntry}
                    onClick={() => void generateLive2DEntry()}
                  >
                    {generatingEntry ? "声明中" : "自动声明"}
                  </button>
                ) : null}
              </div>
            );
            })}
          </div>
        </div>
      ) : null}

      {previewOpen ? (
        <section className="live2dPreviewPanel" aria-label="测试动作和表情">
          <div className="live2dPreviewHeader">
            <div>
              <h3>{previewMode === "candidate" ? "预览待导入模型" : "测试动作/表情"}</h3>
              <p>
                {previewMode === "candidate"
                  ? "保存前确认模型显示、动作和表情是否正常。"
                  : "确认模型自带动作和表情是否正常，后续可用于事件绑定和 AI 表现映射。"}
              </p>
            </div>
            <div className="live2dPreviewActions">
              <button className="secondaryAction compact" type="button" onClick={resetLive2DPreview}>
                <RotateCcw size={16} />
                重置状态
              </button>
              <button className="secondaryAction compact" type="button" onClick={closeLive2DPreview}>
                <XCircle size={17} />
                收起预览
              </button>
            </div>
          </div>

          <div className="live2dPreviewGrid">
            <div className="live2dPreviewStage">
              <Live2DCanvas
                key={`${pet.id}-${previewCanvasKey}`}
                modelPath={previewModelPath ?? pet.modelPath}
                fallbackText={pet.avatar ?? pet.name.slice(0, 2).toUpperCase()}
                expressions={pet.expressions}
                expressionEffects={pet.expressionEffects}
                previewAction={previewAction}
                neutralPreview
                fitMode="previewContain"
              />
            </div>

            <div className="live2dPreviewControls">
              <div className="live2dPreviewStatus" role="status" aria-live="polite">
                <span className={previewLoading ? "live2dPreviewBadge loading" : "live2dPreviewBadge ready"}>
                  {previewLoading ? "扫描中" : "可预览"}
                </span>
                <span className="live2dPreviewStatusText">
                  {previewMessage ?? "读取当前模型入口中的动作和表情。"}
                </span>
              </div>

              {showPreviewKindFilter ? (
                <div className="live2dPreviewFilterBar">
                  <div className="editorSegmented live2dPreviewFilter" role="group" aria-label="预览列表筛选">
                    <button
                      type="button"
                      className={previewKindFilter === "all" ? "editorSegmentOption active" : "editorSegmentOption"}
                      aria-pressed={previewKindFilter === "all"}
                      onClick={() => setPreviewKindFilter("all")}
                    >
                      <span>全部</span>
                      <em>{motionPreviewItems.length + expressionPreviewItems.length}</em>
                    </button>
                    <button
                      type="button"
                      className={previewKindFilter === "motion" ? "editorSegmentOption active" : "editorSegmentOption"}
                      aria-pressed={previewKindFilter === "motion"}
                      onClick={() => setPreviewKindFilter("motion")}
                    >
                      <span>动作</span>
                      <em>{motionPreviewItems.length}</em>
                    </button>
                    <button
                      type="button"
                      className={previewKindFilter === "expression" ? "editorSegmentOption active" : "editorSegmentOption"}
                      aria-pressed={previewKindFilter === "expression"}
                      onClick={() => setPreviewKindFilter("expression")}
                    >
                      <span>表情</span>
                      <em>{expressionPreviewItems.length}</em>
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="live2dPreviewListScroll">
                {showMotionGroup ? (
                  <div className="previewControlGroup">
                    <div className="previewGroupHeading">
                      <h4>动作</h4>
                      <span>{motionPreviewItems.length}</span>
                    </div>
                    {motionPreviewItems.length ? (
                      <div className="previewButtonList">
                        {motionPreviewItems.map((source) => {
                          const previewId = `motion-${source.name}-${source.file}-${source.index}`;
                          const hasDistinctFile = Boolean(source.fileName && source.fileName !== source.name);

                          return (
                            <button
                              className={activePreviewId === previewId ? "previewTrigger active" : "previewTrigger"}
                              type="button"
                              key={previewId}
                              title={hasDistinctFile ? `${source.name} · ${source.fileName}` : source.name}
                              aria-pressed={activePreviewId === previewId}
                              onClick={() => playPreviewMotion(source, source.index)}
                            >
                              <strong>{source.name}</strong>
                              {hasDistinctFile ? <span>{source.fileName}</span> : null}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="previewEmptyText">没有扫描到动作。</p>
                    )}
                  </div>
                ) : null}

                {showExpressionGroup ? (
                  <div className="previewControlGroup">
                    <div className="previewGroupHeading">
                      <h4>表情</h4>
                      <span>{expressionPreviewItems.length}</span>
                    </div>
                    {expressionPreviewItems.length ? (
                      <div className="previewButtonList">
                        {expressionPreviewItems.map((source) => {
                          const previewId = `expression-${source.name}-${source.file}`;
                          const hasDistinctFile = Boolean(source.fileName && source.fileName !== source.name);

                          return (
                            <button
                              className={activePreviewId === previewId ? "previewTrigger active" : "previewTrigger"}
                              type="button"
                              key={previewId}
                              title={hasDistinctFile ? `${source.name} · ${source.fileName}` : source.name}
                              aria-pressed={activePreviewId === previewId}
                              onClick={() => playPreviewExpression(source)}
                            >
                              <strong>{source.name}</strong>
                              {hasDistinctFile ? <span>{source.fileName}</span> : null}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="previewEmptyText">没有扫描到表情。</p>
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {resultMessage && (!resultMessage.ok || resultMessage !== saveResultMessage) ? (
        <div className={resultMessage.ok ? "settingsResult ok" : "settingsResult error"}>
          {resultMessage.ok ? <CheckCircle2 size={17} /> : <XCircle size={17} />}
          <span>{resultMessage.message}</span>
        </div>
      ) : null}

    </div>
  );
}

function normalizeLive2DResourceCheck(
  item: Live2DResourceCheck | { label: string; value: string; ready: boolean }
): { label: string; value: string; ready: boolean } {
  if ("ready" in item) {
    return item;
  }

  return {
    label: item.label,
    value: item.status === "ready" ? item.message : item.message,
    ready: item.status === "ready" || item.status === "warning"
  };
}
