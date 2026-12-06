import { ChevronDown, Lock, Play, Search, Shuffle, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AI_PROMPT_LIMITS } from "../../../shared/aiContract";
import type {
  LocalPetSaveResult,
  PetDefinition,
  PetExpressionKey,
  PetExpressionRandomScope,
  PetExpressionSourceItem
} from "../../../shared/types/pet";
import { PanelSaveActions } from "./EditorShared";
import { commonMappingKeys, expressionOrder } from "./editorNavigation";

interface MappingRowDraft {
  id: string;
  sourceFileName: string;
  runtimeName?: string | number;
  sourceKind: "expression" | "motion";
  mappingKey: string;
  description: string;
}

const mappingKeyPattern = /^[A-Za-z][A-Za-z0-9_-]*$/;

interface MappingRowValidation {
  duplicateKeys: Set<string>;
  invalidRowMessages: string[];
  invalidRowIds: Set<string>;
}

function validateMappingRows(rows: MappingRowDraft[]): MappingRowValidation {
  const filledRows = rows.filter((row) => row.mappingKey.trim());
  const keyCounts = new Map<string, number>();

  for (const row of filledRows) {
    const key = row.mappingKey.trim();
    keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
  }

  const duplicateKeys = new Set(
    [...keyCounts.entries()]
      .filter(([, count]) => count > 1)
      .map(([key]) => key)
  );
  const invalidRowIds = new Set<string>();
  const invalidRowMessages: string[] = [];

  for (const row of filledRows) {
    const key = row.mappingKey.trim();

    if (!mappingKeyPattern.test(key)) {
      invalidRowIds.add(row.id);
    }

    if (duplicateKeys.has(key)) {
      invalidRowIds.add(row.id);
    }
  }

  if ([...invalidRowIds].some((rowId) => {
    const row = filledRows.find((item) => item.id === rowId);
    return row ? !mappingKeyPattern.test(row.mappingKey.trim()) : false;
  })) {
    invalidRowMessages.push("映射 key 只能填写英文开头的英文、数字、下划线或短横线。");
  }

  for (const key of duplicateKeys) {
    invalidRowMessages.push(`映射 key「${key}」重复，请保持每一行唯一。`);
  }

  return {
    duplicateKeys,
    invalidRowMessages,
    invalidRowIds
  };
}

function AutoGrowDescriptionTextarea({
  id,
  placeholder,
  value,
  disabled = false,
  onChange
}: {
  id: string;
  placeholder: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}): JSX.Element {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const textarea = textareaRef.current;

    if (!textarea) {
      return;
    }

    textarea.style.height = "0px";
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [value]);

  return (
    <textarea
      className="mappingDescriptionInput"
      value={value}
      aria-label={`${id} ${placeholder}`}
      disabled={disabled}
      placeholder={placeholder}
      ref={textareaRef}
      rows={1}
      maxLength={AI_PROMPT_LIMITS.expressionDescriptionCharacters}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function MappingKeyInput({
  id,
  value,
  disabled = false,
  onChange
}: {
  id: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const options = commonMappingKeys;

  useEffect(() => {
    if (!open) {
      return;
    }

    const closeOnOutsidePointer = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    window.addEventListener("pointerdown", closeOnOutsidePointer);
    window.addEventListener("keydown", closeOnEscape);

    return () => {
      window.removeEventListener("pointerdown", closeOnOutsidePointer);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return (
    <div className={open ? "mappingKeyCombobox open" : "mappingKeyCombobox"} ref={rootRef}>
      <input
        className="mappingKeySelect"
        value={value}
        aria-label={`${id} 映射 key`}
        aria-autocomplete="list"
        aria-expanded={open}
        disabled={disabled}
        placeholder="可自定义"
        role="combobox"
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
        }}
        onFocus={() => {
          if (!disabled) {
            setOpen(true);
          }
        }}
      />
      <ChevronDown size={15} aria-hidden="true" />
      {open && !disabled ? (
        <div className="mappingKeyMenu" role="listbox" aria-label={`${id} 可选映射 key`}>
          {options.map((key) => (
            <button
              className={key === value ? "mappingKeyOption selected" : "mappingKeyOption"}
              type="button"
              role="option"
              aria-selected={key === value}
              key={key}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange(key);
                setOpen(false);
              }}
            >
              {key}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function createRowId(source: Pick<MappingRowDraft, "sourceKind" | "sourceFileName">, index: number): string {
  return `${source.sourceKind}-${source.sourceFileName}-${index}`;
}

function getSavedMappingKeyForSource(
  pet: PetDefinition,
  source: Pick<MappingRowDraft, "sourceKind" | "sourceFileName" | "runtimeName">,
  sourceIndex: number
): PetExpressionKey | undefined {
  const savedMappingKeys = Object.keys(pet.expressions ?? {}) as PetExpressionKey[];

  return savedMappingKeys.find((key) => {
    const expressionValue = pet.expressions?.[key];
    const mappedSourceKind = pet.expressionSourceKinds?.[key] ?? "expression";
    const mappedSourceFile = pet.expressionSourceFiles?.[key];
    const matchesExpressionIndex =
      source.sourceKind === "expression" &&
      typeof expressionValue === "number" &&
      expressionValue === sourceIndex;

    return Boolean(
      matchesExpressionIndex ||
      (mappedSourceKind === source.sourceKind &&
        mappedSourceFile === source.sourceFileName &&
        String(expressionValue ?? "") === String(source.runtimeName ?? ""))
    );
  });
}

function rowsFromSources(pet: PetDefinition, sources: PetExpressionSourceItem[]): MappingRowDraft[] {
  return sources
    .map((source, index) => {
      const mappedKey = getSavedMappingKeyForSource(pet, source, index);

      return {
        id: createRowId({
          sourceKind: source.sourceKind,
          sourceFileName: source.sourceFileName
        }, index),
        sourceFileName: source.sourceFileName,
        runtimeName: source.runtimeName,
        sourceKind: source.sourceKind,
        mappingKey: mappedKey ?? "",
        description: mappedKey ? pet.expressionDescriptions?.[mappedKey] ?? "" : ""
      };
    })
    .sort((a, b) => Number(Boolean(b.mappingKey)) - Number(Boolean(a.mappingKey)));
}

function getPreferredSourceKind(
  rows: MappingRowDraft[],
  current?: MappingRowDraft["sourceKind"]
): MappingRowDraft["sourceKind"] {
  if (current && rows.some((row) => row.sourceKind === current)) {
    return current;
  }

  return rows.some((row) => row.sourceKind === "motion") ? "motion" : "expression";
}

function createExpressionMappingRows(pet: PetDefinition): MappingRowDraft[] {
  if (pet.expressionSources?.length) {
    return rowsFromSources(pet, pet.expressionSources);
  }

  const savedMappingKeys = Object.keys(pet.expressions ?? {});
  const orderedKeys = [
    ...expressionOrder.filter((key) => savedMappingKeys.includes(key)),
    ...savedMappingKeys.filter((key) => !expressionOrder.includes(key))
  ];

  if (orderedKeys.length) {
    return orderedKeys.map((key) => ({
      id: key,
      sourceFileName: pet.expressionSourceFiles?.[key] ?? String(pet.expressions?.[key] ?? ""),
      runtimeName: pet.expressions?.[key],
      sourceKind: pet.expressionSourceKinds?.[key] ?? "expression",
      mappingKey: key,
      description: pet.expressionDescriptions?.[key] ?? ""
    }));
  }

  return [];
}

export function ExpressionPanel({
  pet,
  onSavedPet,
  onDirtyChange
}: {
  pet: PetDefinition;
  onSavedPet?: (pet: PetDefinition) => void;
  onDirtyChange: (dirty: boolean) => void;
}): JSX.Element {
  const [mappingRows, setMappingRows] = useState<MappingRowDraft[]>(() =>
    createExpressionMappingRows(pet)
  );
  const [saving, setSaving] = useState(false);
  const [activeSourceKind, setActiveSourceKind] = useState<MappingRowDraft["sourceKind"]>("motion");
  const [searchQuery, setSearchQuery] = useState("");
  const [boundOnly, setBoundOnly] = useState(false);
  const [pinnedRowIds, setPinnedRowIds] = useState<Set<string>>(() => new Set());
  const [expressionSelectionMode, setExpressionSelectionMode] = useState(
    pet.expressionSelectionMode ?? "semantic"
  );
  const [expressionRandomScope, setExpressionRandomScope] = useState<PetExpressionRandomScope>(
    pet.expressionRandomScope ?? "all"
  );
  const [randomDialogOpen, setRandomDialogOpen] = useState(false);
  const [draftRandomScope, setDraftRandomScope] = useState<PetExpressionRandomScope>(
    pet.expressionRandomScope ?? "all"
  );
  const [previewMessage, setPreviewMessage] = useState<string>();
  const [activePreviewRowId, setActivePreviewRowId] = useState<string>();
  const activePreviewIdRef = useRef<number | undefined>();
  const [saveResult, setSaveResult] = useState<LocalPetSaveResult>();
  const validation = validateMappingRows(mappingRows);
  const randomMode = expressionSelectionMode === "random";
  const savedDescriptionCharacters = mappingRows
    .filter((row) => row.mappingKey.trim() && row.description.trim() && row.sourceFileName.trim())
    .reduce((total, row) => total + row.description.length, 0);
  const sourceKindCounts = mappingRows.reduce(
    (counts, row) => ({
      ...counts,
      [row.sourceKind]: counts[row.sourceKind] + 1
    }),
    { motion: 0, expression: 0 } as Record<MappingRowDraft["sourceKind"], number>
  );
  const boundKindCounts = mappingRows.reduce(
    (counts, row) => ({
      ...counts,
      [row.sourceKind]: counts[row.sourceKind] + (row.mappingKey.trim() ? 1 : 0)
    }),
    { motion: 0, expression: 0 } as Record<MappingRowDraft["sourceKind"], number>
  );
  const totalBoundCount = boundKindCounts.motion + boundKindCounts.expression;
  const activeKindRows = mappingRows.filter((row) => row.sourceKind === activeSourceKind);
  const activeBoundCount = boundKindCounts[activeSourceKind];
  const normalizedSearchQuery = searchQuery.trim().toLowerCase();
  const hasActiveFilter = Boolean(normalizedSearchQuery || boundOnly);
  const visibleMappingRows = activeKindRows.filter((row) => {
    if (pinnedRowIds.has(row.id)) {
      return true;
    }

    if (boundOnly && !row.mappingKey.trim()) {
      return false;
    }

    if (!normalizedSearchQuery) {
      return true;
    }

    return (
      row.sourceFileName.toLowerCase().includes(normalizedSearchQuery) ||
      row.mappingKey.toLowerCase().includes(normalizedSearchQuery) ||
      row.description.toLowerCase().includes(normalizedSearchQuery)
    );
  });
  const visibleRowIds = new Set(visibleMappingRows.map((row) => row.id));
  const hiddenInvalidCount = randomMode
    ? 0
    : [...validation.invalidRowIds].filter((rowId) => !visibleRowIds.has(rowId)).length;
  const activeSourceLabel = activeSourceKind === "motion" ? "动作" : "表情";
  const randomScopeLabel =
    expressionRandomScope === "motion"
      ? "动作"
      : expressionRandomScope === "expression"
        ? "表情"
        : "全部";
  const descriptionLimitExceeded =
    !randomMode &&
    savedDescriptionCharacters > AI_PROMPT_LIMITS.expressionDescriptionsTotalCharacters;
  const randomScopeCounts = sourceKindCounts;
  const randomScopeTotal = randomScopeCounts.motion + randomScopeCounts.expression;
  const selectedRandomScopeCount =
    expressionRandomScope === "motion"
      ? randomScopeCounts.motion
      : expressionRandomScope === "expression"
        ? randomScopeCounts.expression
        : randomScopeTotal;
  const draftRandomScopeCount =
    draftRandomScope === "motion"
      ? randomScopeCounts.motion
      : draftRandomScope === "expression"
        ? randomScopeCounts.expression
        : randomScopeTotal;

  useEffect(() => {
    const nextRows = createExpressionMappingRows(pet);

    setMappingRows(nextRows);
    setPinnedRowIds((current) => (current.size ? new Set() : current));
    setActiveSourceKind((current) => getPreferredSourceKind(nextRows, current));
    setExpressionSelectionMode(pet.expressionSelectionMode ?? "semantic");
    setExpressionRandomScope(pet.expressionRandomScope ?? "all");
    setDraftRandomScope(pet.expressionRandomScope ?? "all");
    setPreviewMessage(undefined);
    setSaveResult(undefined);
    onDirtyChange(false);
  }, [onDirtyChange, pet]);

  useEffect(() => {
    setSearchQuery("");
    setBoundOnly(false);
    setPinnedRowIds((current) => (current.size ? new Set() : current));
  }, [pet.id]);

  useEffect(() => {
    setPinnedRowIds((current) => (current.size ? new Set() : current));
  }, [activeSourceKind, boundOnly, searchQuery]);

  useEffect(() => {
    if (!randomDialogOpen) {
      return;
    }

    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setRandomDialogOpen(false);
      }
    };

    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [randomDialogOpen]);

  useEffect(() => {
    return window.desktopPet?.petWindow.onSourcePreviewFinished(({ id }) => {
      if (activePreviewIdRef.current === id) {
        activePreviewIdRef.current = undefined;
        setActivePreviewRowId(undefined);
      }
    });
  }, []);

  const previewSource = async (row: MappingRowDraft): Promise<void> => {
    if (!pet.modelPath || row.runtimeName === undefined) {
      setPreviewMessage("该资源暂时不能在桌面桌宠中预览。");
      return;
    }

    const result = await window.desktopPet?.petWindow.previewSource({
      petId: pet.id,
      source: {
        sourceFileName: row.sourceFileName,
        runtimeName: row.runtimeName,
        sourceKind: row.sourceKind
      }
    });

    if (!result?.ok) {
      setPreviewMessage(result?.message ?? "桌面预览未能启动。");
      return;
    }

    activePreviewIdRef.current = result.previewId;
    setActivePreviewRowId(row.id);
    setPreviewMessage("正在桌面桌宠中预览。");
  };

  const updateMappingRow = (id: string, nextDraft: Partial<MappingRowDraft>): void => {
    if (hasActiveFilter) {
      setPinnedRowIds((current) => {
        if (current.has(id)) {
          return current;
        }
        const next = new Set(current);
        next.add(id);
        return next;
      });
    }
    setMappingRows((rows) =>
      rows.map((row) => (row.id === id ? { ...row, ...nextDraft } : row))
    );
    onDirtyChange(true);
  };

  const saveMappings = async (): Promise<void> => {
    if (pet.id === "new-pet") {
      setSaveResult({
        ok: false,
        message: "请先保存基础信息，再保存表现映射。"
      });
      return;
    }

    if (!randomMode && validation.invalidRowMessages.length) {
      setSaveResult({
        ok: false,
        message: validation.invalidRowMessages.join(" ")
      });
      return;
    }
    if (!randomMode && savedDescriptionCharacters > AI_PROMPT_LIMITS.expressionDescriptionsTotalCharacters) {
      setSaveResult({
        ok: false,
        message: `全部表现描述合计不能超过 ${AI_PROMPT_LIMITS.expressionDescriptionsTotalCharacters} 个字符。`
      });
      return;
    }

    setSaving(true);
    setSaveResult(undefined);

    const result = await window.desktopPet?.petConfig.saveExpressionMappings({
      petId: pet.id,
      mappings: randomMode
        ? []
        : mappingRows
          .filter((row) => row.mappingKey.trim() && row.description.trim() && row.sourceFileName.trim())
          .map((row) => ({
            sourceFileName: row.sourceFileName,
            runtimeName: row.runtimeName,
            sourceKind: row.sourceKind,
            mappingKey: row.mappingKey,
            description: row.description
          })),
      sources: mappingRows
        .filter((row) => row.sourceFileName.trim())
        .map((row) => ({
          sourceFileName: row.sourceFileName,
          runtimeName: row.runtimeName,
          sourceKind: row.sourceKind
        })),
      expressionSelectionMode,
      expressionRandomScope
    });

    setSaving(false);
    setSaveResult(result);

    if (result?.ok) {
      setPinnedRowIds((current) => (current.size ? new Set() : current));
      onDirtyChange(false);

      if (result.pet) {
        onSavedPet?.(result.pet);
      }
    }
  };

  const openRandomDialog = (): void => {
    setDraftRandomScope(expressionRandomScope);
    setRandomDialogOpen(true);
  };

  const enableRandomMode = (): void => {
    setExpressionSelectionMode("random");
    setExpressionRandomScope(draftRandomScope);
    setRandomDialogOpen(false);
    setSaveResult(undefined);
    setPreviewMessage("随机表现已开启：AI 回复时会随机播放表情。");
    onDirtyChange(true);
  };

  const disableRandomMode = (): void => {
    setExpressionSelectionMode("semantic");
    setRandomDialogOpen(false);
    setSaveResult(undefined);
    setPreviewMessage("随机表现已关闭：AI 回复时会按映射描述选择表情。");
    onDirtyChange(true);
  };

  const clearFilters = (): void => {
    setSearchQuery("");
    setBoundOnly(false);
    setPinnedRowIds((current) => (current.size ? new Set() : current));
  };

  const revealHiddenInvalidRows = (): void => {
    const hasHiddenInvalidInActiveKind = mappingRows.some(
      (row) =>
        row.sourceKind === activeSourceKind &&
        validation.invalidRowIds.has(row.id) &&
        !visibleRowIds.has(row.id)
    );
    setSearchQuery("");
    setBoundOnly(false);
    setPinnedRowIds((current) => (current.size ? new Set() : current));
    if (hasHiddenInvalidInActiveKind) {
      return;
    }
    const firstHiddenInvalidRow = mappingRows.find(
      (row) => validation.invalidRowIds.has(row.id) && !visibleRowIds.has(row.id)
    );
    if (firstHiddenInvalidRow && firstHiddenInvalidRow.sourceKind !== activeSourceKind) {
      setActiveSourceKind(firstHiddenInvalidRow.sourceKind);
    }
  };

  return (
    <div className="editorPanel expressionMappingPanel">
      <div className="panelTitleRow">
        <div>
          <h2>表现映射</h2>
          <p>为已导入的 Live2D 动作 / 表情绑定映射 key 和描述；配置后 AI 可分析聊天语境并触发对应表情。</p>
        </div>
        <button
          className={randomMode ? "mappingRandomToggle active" : "mappingRandomToggle"}
          type="button"
          title="随机表现"
          aria-pressed={randomMode}
          onClick={openRandomDialog}
        >
          <Shuffle size={15} aria-hidden="true" />
          <span>随机</span>
          {randomMode ? <span className="mappingRandomDot" aria-hidden="true" /> : null}
        </button>
      </div>

      {randomMode ? (
        <div className="mappingRandomBanner" role="status" aria-live="polite">
          <span className="mappingRandomBannerIcon" aria-hidden="true">
            <Lock size={15} />
          </span>
          <div className="mappingRandomBannerCopy">
            <strong>随机表现已开启，映射编辑已锁定</strong>
            <span>
              当前范围：{randomScopeLabel}（{selectedRandomScopeCount} 个）。AI 回复时将随机播放，仍可点击「预览」测试源文件。
            </span>
          </div>
          <div className="mappingRandomBannerActions">
            <button className="secondaryAction compact" type="button" onClick={openRandomDialog}>
              调整范围
            </button>
            <button className="secondaryAction compact" type="button" onClick={disableRandomMode}>
              关闭随机
            </button>
          </div>
        </div>
      ) : null}

      <div className="mappingToolbar">
        <div className="editorSegmented mappingSourceSwitch" role="group" aria-label="源文件类型">
          <button
            className={
              activeSourceKind === "motion"
                ? "editorSegmentOption mappingSourceButton active"
                : "editorSegmentOption mappingSourceButton"
            }
            type="button"
            aria-pressed={activeSourceKind === "motion"}
            onClick={() => setActiveSourceKind("motion")}
          >
            <span>动作</span>
            <strong className="mappingCountBadge">{sourceKindCounts.motion}</strong>
          </button>
          <button
            className={
              activeSourceKind === "expression"
                ? "editorSegmentOption mappingSourceButton active"
                : "editorSegmentOption mappingSourceButton"
            }
            type="button"
            aria-pressed={activeSourceKind === "expression"}
            onClick={() => setActiveSourceKind("expression")}
          >
            <span>表情</span>
            <strong className="mappingCountBadge">{sourceKindCounts.expression}</strong>
          </button>
        </div>

        <div className="mappingFilterControls">
          <div className="mappingSearchField">
            <Search size={14} className="mappingSearchIcon" aria-hidden="true" />
            <input
              type="search"
              className="mappingSearchInput"
              value={searchQuery}
              placeholder="搜索文件名、key 或描述"
              aria-label="筛选动作或表情"
              onChange={(event) => setSearchQuery(event.target.value)}
            />
            {searchQuery ? (
              <button
                type="button"
                className="mappingSearchClear"
                aria-label="清空搜索"
                title="清空搜索"
                onClick={() => setSearchQuery("")}
              >
                <X size={13} aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <button
            type="button"
            className={boundOnly ? "mappingBoundToggle active" : "mappingBoundToggle"}
            aria-pressed={boundOnly}
            onClick={() => setBoundOnly((current) => !current)}
          >
            <span>仅看已绑定</span>
            <strong className="mappingCountBadge">{activeBoundCount}</strong>
          </button>
        </div>
      </div>

      <div className="mappingMetaRow">
        <div className="mappingMetaLead">
          <p className="mappingSourceSummary">
            {pet.modelPath
              ? `已自动识别 ${sourceKindCounts.motion} 动作 · ${sourceKindCounts.expression} 表情 · 已绑定 ${totalBoundCount} 项`
              : "导入 Live2D 模型后会自动识别动作和表情。"}
          </p>
          {hasActiveFilter && activeKindRows.length > 0 ? (
            <span className="mappingFilterStat">
              显示 {visibleMappingRows.length} / {activeKindRows.length}
              <button type="button" className="mappingInlineLink" onClick={clearFilters}>
                重置
              </button>
            </span>
          ) : null}
        </div>
        {hiddenInvalidCount > 0 ? (
          <p className="mappingHiddenErrorHint" role="alert">
            另有 {hiddenInvalidCount} 项映射 key 有误
            <button type="button" className="mappingInlineLink danger" onClick={revealHiddenInvalidRows}>
              定位查看
            </button>
          </p>
        ) : previewMessage ? (
          <p className="mappingPreviewMessage" role="status" aria-live="polite">{previewMessage}</p>
        ) : null}
      </div>

      <div className={randomMode ? "mappingEditArea randomLocked" : "mappingEditArea"}>
        <div className="mappingHeaderRow" aria-hidden="true">
          <span>源文件</span>
          <span className="mappingHeaderCenter">预览</span>
          <span>映射 key</span>
          <span>{activeSourceLabel}描述</span>
        </div>

        <div className="mappingList">
        {visibleMappingRows.length ? visibleMappingRows.map((row) => {
          const bound = Boolean(row.mappingKey.trim());
          const invalid = !randomMode && validation.invalidRowIds.has(row.id);
          const rowClassName = [
            "mappingRow",
            bound ? "bound" : "",
            invalid ? "invalid" : ""
          ].filter(Boolean).join(" ");

          return (
          <div className={rowClassName} key={row.id}>
            <input
              className="expressionSourceInput"
              value={row.sourceFileName}
              title={row.sourceFileName}
              readOnly
              disabled={randomMode}
              placeholder="导入后显示源文件"
              aria-label={`${row.id} 源文件名`}
            />
            <button
              className={activePreviewRowId === row.id ? "mappingPreviewButton active" : "mappingPreviewButton"}
              type="button"
              disabled={row.runtimeName === undefined}
              title="在桌面桌宠中预览"
              onClick={() => void previewSource(row)}
            >
              <Play size={12} fill="currentColor" aria-hidden="true" />
              预览
            </button>
            <MappingKeyInput
              id={row.id}
              value={row.mappingKey}
              disabled={randomMode}
              onChange={(value) => updateMappingRow(row.id, { mappingKey: value })}
            />
            <AutoGrowDescriptionTextarea
              id={row.id}
              placeholder={`描述该${activeSourceLabel}`}
              value={row.description}
              disabled={randomMode}
              onChange={(value) => updateMappingRow(row.id, { description: value })}
            />
            {invalid ? (
              <span className="mappingRowErrorIcon" title="映射 key 只能填写英文且不能重复" aria-label="映射 key 错误">
                <X size={13} aria-hidden="true" />
              </span>
            ) : null}
          </div>
          );
        }) : activeKindRows.length > 0 && hasActiveFilter ? (
          <div className="mappingEmptyState filtered">
            <span>没有符合筛选条件的{activeSourceLabel}。</span>
            <button className="secondaryAction compact" type="button" onClick={clearFilters}>
              清空筛选
            </button>
          </div>
        ) : (
          <div className="mappingEmptyState">
            {pet.modelPath ? `没有识别到${activeSourceLabel}源文件。` : "导入模型后显示源文件。"}
          </div>
        )}
        </div>
      </div>

      {randomDialogOpen ? (
        <div className="mappingRandomOverlay" role="dialog" aria-modal="true" aria-label="随机表现">
          <div className="mappingRandomDialog">
            <div className="mappingRandomDialogHeader">
              <span className="mappingRandomIcon" aria-hidden="true">
                <Shuffle size={18} />
              </span>
              <div>
                <h3>随机表现</h3>
                <p>开启后，AI 回复时会随机播放所选范围内的表情或动作。</p>
              </div>
            </div>
            <div className="mappingRandomChoices">
              {[
                { value: "motion", label: "动作", count: randomScopeCounts.motion },
                { value: "expression", label: "表情", count: randomScopeCounts.expression },
                { value: "all", label: "全部", count: randomScopeTotal }
              ].map((option) => (
                <button
                  className={draftRandomScope === option.value ? "mappingRandomChoice active" : "mappingRandomChoice"}
                  type="button"
                  disabled={!option.count}
                  key={option.value}
                  onClick={() => setDraftRandomScope(option.value as PetExpressionRandomScope)}
                >
                  <strong>{option.label}</strong>
                  <span>{option.count} 个</span>
                </button>
              ))}
            </div>
            {!randomScopeTotal ? (
              <p className="mappingRandomWarning">还没有可随机的动作或表情，请先扫描当前模型。</p>
            ) : null}
            <div className="mappingRandomActions">
              {randomMode ? (
                <button className="secondaryAction" type="button" onClick={disableRandomMode}>
                  关闭随机
                </button>
              ) : null}
              <button className="secondaryAction" type="button" onClick={() => setRandomDialogOpen(false)}>
                取消
              </button>
              <button className="primaryAction" type="button" disabled={!draftRandomScopeCount} onClick={enableRandomMode}>
                启用随机
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {!randomMode ? (
        <p className={descriptionLimitExceeded ? "panelSubtleNote mappingCharNote overLimit" : "panelSubtleNote mappingCharNote"}>
          已填写描述 {savedDescriptionCharacters}/{AI_PROMPT_LIMITS.expressionDescriptionsTotalCharacters} 字符；单项最多 {AI_PROMPT_LIMITS.expressionDescriptionCharacters} 字符。
        </p>
      ) : null}
      <PanelSaveActions onSave={() => void saveMappings()} saving={saving} result={saveResult} />
    </div>
  );
}
