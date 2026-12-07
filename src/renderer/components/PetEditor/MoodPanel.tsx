import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent
} from "react";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  FileAudio,
  Gauge,
  LoaderCircle,
  Play,
  Square,
  Trash2,
  Volume2
} from "lucide-react";
import { moodVoiceFallbackChains, petMoodRanges, type PetMoodRangeId } from "../../../shared/mood";
import type { LocalPetSaveResult, PetDefinition, PetMoodSettings } from "../../../shared/types/pet";
import type { PresetVoiceOverview } from "../../../shared/types/presetVoice";
import type { PetMoodDisplayState } from "../../../shared/types/mood";
import { base64ToBlob } from "../../pet-window/audioUtils";
import { AppleSelect, PanelSaveActions } from "./EditorShared";
import { getPetLineText } from "./petEditorDrafts";

const defaultRangeId: PetMoodRangeId = "calm";

type VoiceFallbackInfo =
  | { kind: "own" }
  | { kind: "fallback"; rangeId: PetMoodRangeId; rangeLabel: string }
  | { kind: "default" };

type ActivePreviewKind = "reference" | "preset";

function extractVoiceTexts(moodSettings?: PetMoodSettings): Partial<Record<PetMoodRangeId, string>> {
  return Object.fromEntries(
    petMoodRanges.map((range) => [
      range.id,
      moodSettings?.ranges?.[range.id]?.voiceOverride?.referenceText ?? ""
    ])
  );
}

function normalizeComparableMoodSettings(moodSettings?: PetMoodSettings): string {
  const ranges: Record<string, unknown> = {};
  for (const range of petMoodRanges) {
    const entry = moodSettings?.ranges?.[range.id];
    if (!entry) continue;
    const normalized: Record<string, unknown> = {};
    if (entry.enterSource) {
      normalized.enterSource = {
        sourceKind: entry.enterSource.sourceKind,
        sourceFileName: entry.enterSource.sourceFileName,
        runtimeName: entry.enterSource.runtimeName ?? ""
      };
    }
    const enterText = entry.enterLine ? getPetLineText(entry.enterLine) : "";
    if (enterText) {
      normalized.enterLine = enterText;
    }
    if (entry.voiceOverride) {
      normalized.voiceOverride = {
        referenceAudio: entry.voiceOverride.referenceAudio,
        referenceText: entry.voiceOverride.referenceText
      };
    }
    if (Object.keys(normalized).length > 0) {
      ranges[range.id] = normalized;
    }
  }
  return JSON.stringify(ranges);
}

function resolveVoiceFallback(rangeId: PetMoodRangeId, moodSettings: PetMoodSettings): VoiceFallbackInfo {
  if (moodSettings.ranges?.[rangeId]?.voiceOverride?.referenceAudio) {
    return { kind: "own" };
  }
  const chain = moodVoiceFallbackChains[rangeId];
  for (let index = 1; index < chain.length; index += 1) {
    const candidateId = chain[index];
    if (moodSettings.ranges?.[candidateId]?.voiceOverride?.referenceAudio) {
      const candidate = petMoodRanges.find((item) => item.id === candidateId);
      if (candidate) {
        return { kind: "fallback", rangeId: candidate.id, rangeLabel: candidate.label };
      }
    }
  }
  return { kind: "default" };
}

export function MoodPanel({
  pet,
  onSavedPet,
  onDirtyChange,
  onOpenPresetVoice
}: {
  pet: PetDefinition;
  onSavedPet?: (pet: PetDefinition) => void;
  onDirtyChange: (dirty: boolean) => void;
  onOpenPresetVoice?: () => void;
}): JSX.Element {
  const [baselineSettings, setBaselineSettings] = useState<PetMoodSettings>(pet.moodSettings ?? {});
  const [settings, setSettings] = useState<PetMoodSettings>(pet.moodSettings ?? {});
  const [display, setDisplay] = useState<PetMoodDisplayState>();
  const [selectedRangeId, setSelectedRangeId] = useState<PetMoodRangeId>(defaultRangeId);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<LocalPetSaveResult>();
  const [voiceTexts, setVoiceTexts] = useState<Partial<Record<PetMoodRangeId, string>>>(() =>
    extractVoiceTexts(pet.moodSettings)
  );
  const [presetVoiceOverview, setPresetVoiceOverview] = useState<PresetVoiceOverview>();
  const [playingPreview, setPlayingPreview] = useState<ActivePreviewKind>();
  const [loadingPreview, setLoadingPreview] = useState<ActivePreviewKind>();

  const prevPetIdRef = useRef<string>(pet.id);
  const dirtyRef = useRef(false);
  const voiceMutationInFlightRef = useRef(false);
  const previewAudioRef = useRef<HTMLAudioElement>();
  const previewUrlRef = useRef<string>();
  const previewTokenRef = useRef(0);
  const rangeButtonRefs = useRef<Partial<Record<PetMoodRangeId, HTMLButtonElement | null>>>({});

  const voiceConnected = Boolean(pet.voiceModelSettings?.connected && pet.voiceModelSettings.enabled);
  const sourceOptions = useMemo(
    () => [
      { value: "", label: "无" },
      ...(pet.expressionSources ?? []).map((source) => ({
        value: `${source.sourceKind}:${source.sourceFileName}:${String(source.runtimeName ?? "")}`,
        label: `${source.sourceKind === "motion" ? "动作" : "表情"} · ${source.description || source.sourceFileName}`
      }))
    ],
    [pet.expressionSources]
  );

  const dirty = useMemo(
    () => normalizeComparableMoodSettings(settings) !== normalizeComparableMoodSettings(baselineSettings),
    [settings, baselineSettings]
  );

  useEffect(() => {
    dirtyRef.current = dirty;
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  const stopPreviewAudio = useCallback((): void => {
    previewTokenRef.current += 1;
    previewAudioRef.current?.pause();
    previewAudioRef.current = undefined;
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = undefined;
    }
    setPlayingPreview(undefined);
    setLoadingPreview(undefined);
  }, []);

  useEffect(() => () => {
    stopPreviewAudio();
  }, [stopPreviewAudio]);

  useEffect(() => {
    const incoming = pet.moodSettings ?? {};
    if (prevPetIdRef.current !== pet.id) {
      prevPetIdRef.current = pet.id;
      setBaselineSettings(incoming);
      setSettings(incoming);
      setVoiceTexts(extractVoiceTexts(incoming));
      setSelectedRangeId(defaultRangeId);
      setDisplay(undefined);
      setResult(undefined);
      stopPreviewAudio();
      return;
    }

    setBaselineSettings(incoming);
    if (!dirtyRef.current && !voiceMutationInFlightRef.current) {
      setSettings(incoming);
      setVoiceTexts(extractVoiceTexts(incoming));
    }
  }, [pet.id, pet.moodSettings, stopPreviewAudio]);

  useEffect(() => {
    let active = true;
    void window.desktopPet?.mood.getEditorState(pet.id).then((state) => {
      if (!active) return;
      setDisplay(state.display);
      setSelectedRangeId(state.display.rangeId);
    }).catch(() => {
      if (active) setResult({ ok: false, message: "心情状态读取失败，请重试。" });
    });
    return () => { active = false; };
  }, [pet.id]);

  useEffect(() => {
    let active = true;
    void window.desktopPet?.presetVoice.getOverview(pet.id).then((overview) => {
      if (active) setPresetVoiceOverview(overview);
    }).catch(() => {
      if (active) setPresetVoiceOverview(undefined);
    });
    return () => { active = false; };
  }, [pet.id, pet.moodSettings, pet.voiceModelSettings]);

  const selectRange = useCallback((nextId: PetMoodRangeId): void => {
    setSelectedRangeId(nextId);
    stopPreviewAudio();
  }, [stopPreviewAudio]);

  const updateRange = (id: PetMoodRangeId, patch: Record<string, unknown>): void => {
    setSettings((current) => ({
      ranges: {
        ...(current.ranges ?? {}),
        [id]: { ...(current.ranges?.[id] ?? {}), ...patch }
      }
    }));
    setResult(undefined);
  };

  const playBase64Audio = useCallback(async (
    kind: ActivePreviewKind,
    fetchAudio: () => Promise<{ ok: boolean; message?: string; audioBase64?: string; mimeType?: string }> | undefined,
    fallbackError: string
  ): Promise<void> => {
    if (playingPreview === kind || loadingPreview === kind) {
      stopPreviewAudio();
      return;
    }
    stopPreviewAudio();
    const token = previewTokenRef.current;
    setLoadingPreview(kind);
    setResult(undefined);

    try {
      const response = await fetchAudio();
      if (token !== previewTokenRef.current) return;
      if (!response?.ok || !response.audioBase64) {
        setLoadingPreview(undefined);
        setResult({ ok: false, message: response?.message ?? fallbackError });
        return;
      }

      const url = URL.createObjectURL(base64ToBlob(response.audioBase64, response.mimeType ?? "audio/wav"));
      if (token !== previewTokenRef.current) {
        URL.revokeObjectURL(url);
        return;
      }

      previewUrlRef.current = url;
      const audio = new Audio(url);
      previewAudioRef.current = audio;

      const cleanupIfCurrent = (): void => {
        if (previewUrlRef.current === url) {
          URL.revokeObjectURL(url);
          previewUrlRef.current = undefined;
          previewAudioRef.current = undefined;
          setPlayingPreview(undefined);
        }
      };

      audio.addEventListener("ended", cleanupIfCurrent, { once: true });
      audio.addEventListener("error", () => {
        cleanupIfCurrent();
        setResult({ ok: false, message: fallbackError });
      }, { once: true });

      await audio.play();
      if (token !== previewTokenRef.current) {
        audio.pause();
        cleanupIfCurrent();
        return;
      }
      setLoadingPreview(undefined);
      setPlayingPreview(kind);
    } catch {
      if (token !== previewTokenRef.current) return;
      stopPreviewAudio();
      setResult({ ok: false, message: fallbackError });
    }
  }, [loadingPreview, playingPreview, stopPreviewAudio]);

  const save = async (): Promise<void> => {
    const missingReferenceText = Object.values(settings.ranges ?? {}).some((range) =>
      Boolean(range.voiceOverride) && !range.voiceOverride?.referenceText.trim()
    );
    if (missingReferenceText) {
      setResult({ ok: false, message: "请填写参考音频中实际说出的内容后再保存。" });
      return;
    }
    setSaving(true);
    try {
      const next = await window.desktopPet?.mood.saveSettings({ petId: pet.id, settings });
      setResult(next ?? { ok: false, message: "心情配置保存失败。" });
      if (next?.ok && next.pet) {
        const savedMood = next.pet.moodSettings ?? {};
        setBaselineSettings(savedMood);
        setSettings(savedMood);
        setVoiceTexts(extractVoiceTexts(savedMood));
        onSavedPet?.(next.pet);
      }
    } finally {
      setSaving(false);
    }
  };

  const importVoice = async (id: PetMoodRangeId): Promise<void> => {
    const referenceText = voiceTexts[id]?.trim() ?? "";
    stopPreviewAudio();
    voiceMutationInFlightRef.current = true;
    try {
      const imported = await window.desktopPet?.mood.importRangeVoice({ petId: pet.id, rangeId: id, referenceText });
      if (imported?.ok && imported.fileName) {
        const nextOverride = { referenceAudio: imported.fileName, referenceText };
        setSettings((current) => ({
          ranges: {
            ...(current.ranges ?? {}),
            [id]: { ...(current.ranges?.[id] ?? {}), voiceOverride: nextOverride }
          }
        }));
        if (imported.persisted) {
          setBaselineSettings((current) => ({
            ranges: {
              ...(current.ranges ?? {}),
              [id]: { ...(current.ranges?.[id] ?? {}), voiceOverride: nextOverride }
            }
          }));
        }
      }
      if (imported && !imported.canceled) {
        setResult({ ok: imported.ok, message: imported.message });
      }
    } catch {
      setResult({ ok: false, message: "参考音频选择失败，请重试。" });
    } finally {
      voiceMutationInFlightRef.current = false;
    }
  };

  const removeVoice = async (id: PetMoodRangeId): Promise<void> => {
    stopPreviewAudio();
    voiceMutationInFlightRef.current = true;
    try {
      const removed = await window.desktopPet?.mood.removeRangeVoice({ petId: pet.id, rangeId: id });
      if (removed?.ok) {
        setSettings((current) => {
          const nextRanges = { ...(current.ranges ?? {}) };
          const entry = nextRanges[id];
          if (entry) {
            const { voiceOverride: _voice, ...rest } = entry;
            if (Object.keys(rest).length) nextRanges[id] = rest;
            else delete nextRanges[id];
          }
          return { ranges: nextRanges };
        });
        setVoiceTexts((current) => ({ ...current, [id]: "" }));
        if (removed.pet) {
          setBaselineSettings(removed.pet.moodSettings ?? {});
          onSavedPet?.(removed.pet);
        } else {
          setBaselineSettings((current) => {
            const nextRanges = { ...(current.ranges ?? {}) };
            const entry = nextRanges[id];
            if (entry) {
              const { voiceOverride: _voice, ...rest } = entry;
              if (Object.keys(rest).length) nextRanges[id] = rest;
              else delete nextRanges[id];
            }
            return { ranges: nextRanges };
          });
        }
      }
      if (removed) setResult(removed);
    } catch {
      setResult({ ok: false, message: "移除参考音频失败，请重试。" });
    } finally {
      voiceMutationInFlightRef.current = false;
    }
  };

  const selectedIndex = Math.max(0, petMoodRanges.findIndex((range) => range.id === selectedRangeId));
  const selectedRange = petMoodRanges[selectedIndex] ?? petMoodRanges[3];
  const isLiveRange = display?.rangeId === selectedRange.id;
  const rangeSettings = settings.ranges?.[selectedRange.id];
  const source = rangeSettings?.enterSource;
  const enterLineValue = rangeSettings?.enterLine;
  const enterLine = enterLineValue ? getPetLineText(enterLineValue) : "";
  const sourceValue = source ? `${source.sourceKind}:${source.sourceFileName}:${String(source.runtimeName ?? "")}` : "";
  const voice = rangeSettings?.voiceOverride;
  const voiceFallback = resolveVoiceFallback(selectedRange.id, settings);
  const referenceTextValue = voiceTexts[selectedRange.id] ?? voice?.referenceText ?? "";
  const needsReferenceText = Boolean(voice && !referenceTextValue.trim());

  const presetEnterTarget = presetVoiceOverview?.targets.find(
    (target) => target.kind === "mood-enter-line" && target.moodRangeId === selectedRange.id
  );
  const enterLineDraftChanged = Boolean(
    enterLine.trim() && presetEnterTarget && presetEnterTarget.text.trim() !== enterLine.trim()
  );
  const presetStatusKey = enterLineDraftChanged ? "stale" : (presetEnterTarget?.status ?? "missing");
  const canPreviewPresetVoice = Boolean(!enterLineDraftChanged && presetEnterTarget?.status === "ready");

  const behaviorConfiguredCount = petMoodRanges.filter((range) => {
    const entry = settings.ranges?.[range.id];
    return Boolean(entry?.enterSource || entry?.enterLine);
  }).length;
  const voiceConfiguredCount = petMoodRanges.filter((range) =>
    Boolean(settings.ranges?.[range.id]?.voiceOverride)
  ).length;

  const moodPosition = display ? `${Math.max(0, Math.min(100, (display.value + 100) / 2))}%` : "50%";
  const overviewStyle = { "--mood-position": moodPosition } as CSSProperties;

  const handleScaleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    let nextIndex: number | undefined;
    if (event.key === "ArrowLeft") {
      nextIndex = (index + petMoodRanges.length - 1) % petMoodRanges.length;
    } else if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % petMoodRanges.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = petMoodRanges.length - 1;
    }
    if (nextIndex === undefined) return;
    event.preventDefault();
    const nextRange = petMoodRanges[nextIndex];
    selectRange(nextRange.id);
    rangeButtonRefs.current[nextRange.id]?.focus();
  };

  const voiceBadgeText = voiceFallback.kind === "own"
    ? "已设专属语音"
    : voiceFallback.kind === "fallback"
      ? `沿用「${voiceFallback.rangeLabel}」语音`
      : "使用默认语音";

  const voiceCardSubtext = voice
    ? needsReferenceText
      ? "已导入音频，请补充下方参考文本并保存"
      : "当前区间将优先使用此参考音频"
    : voiceFallback.kind === "fallback"
      ? `未单独设置，当前将沿用「${voiceFallback.rangeLabel}」的参考语音`
      : "未单独设置，当前将沿用声音模型里的默认参考音频";

  const presetStatusText = enterLineDraftChanged
    ? "台词已修改，保存后需重新生成"
    : presetEnterTarget?.status === "ready"
      ? "预设台词语音已生成"
      : presetEnterTarget?.status === "stale"
        ? "台词已修改，需重新生成"
        : presetEnterTarget?.status === "invalid"
          ? "语音资源无效，需重新生成"
          : "尚未生成预设台词语音";

  return (
    <section className="editorPanel moodPanel" aria-label="心情设置">
      <div className="moodHero">
        <div className="moodHeroTitle">
          <span className="moodHeroIcon" aria-hidden="true"><Gauge size={20} /></span>
          <div>
            <h2>心情</h2>
            <p>为七个心情区间分别设置进入表现、触发台词与专属参考语音。</p>
          </div>
        </div>
        <div
          className="moodCurrent"
          data-mood={display?.rangeId ?? "calm"}
          aria-live="polite"
        >
          <span>实时心情</span>
          {display ? (
            <>
              <strong>{display.value}</strong>
              <em>{display.label}</em>
            </>
          ) : (
            <>
              <strong className="loading">···</strong>
              <em>读取中</em>
            </>
          )}
        </div>
      </div>

      <div className="moodOverview" style={overviewStyle} data-live-mood={display?.rangeId ?? "calm"}>
        <div className="moodOverviewMeta">
          <div className="moodOverviewHeading">
            <strong>心情区间</strong>
            <span>点选或按左右键切换区间</span>
          </div>
          <div className="moodOverviewSummary" aria-label="区间配置进度">
            <span className="moodLegendItem"><i className="moodMicroDot behavior active" aria-hidden="true" />表现 {behaviorConfiguredCount}/{petMoodRanges.length}</span>
            <span className="moodLegendItem"><i className="moodMicroDot voice active" aria-hidden="true" />语音 {voiceConfiguredCount}/{petMoodRanges.length}</span>
          </div>
        </div>
        <div className="moodScale" role="tablist" aria-label="选择心情区间">
          <span className="moodScaleTrack" aria-hidden="true">
            <i
              className={display ? "moodValueMarker" : "moodValueMarker loading"}
              data-value={display?.value ?? ""}
              data-mood={display?.rangeId ?? "calm"}
            />
          </span>
          {petMoodRanges.map((range, index) => {
            const current = display?.rangeId === range.id;
            const selected = selectedRange.id === range.id;
            const entry = settings.ranges?.[range.id];
            const hasBehavior = Boolean(entry?.enterSource || entry?.enterLine);
            const hasVoice = Boolean(entry?.voiceOverride);
            const configured = hasBehavior || hasVoice;
            const dotTitle = `${range.label}：${hasBehavior ? "已设进入表现" : "未设进入表现"}，${hasVoice ? "已设专属语音" : "未设专属语音"}`;

            return (
              <button
                ref={(node) => { rangeButtonRefs.current[range.id] = node; }}
                className={[
                  "moodScaleOption",
                  selected ? "selected" : "",
                  current ? "current" : "",
                  configured ? "configured" : ""
                ].filter(Boolean).join(" ")}
                data-mood={range.id}
                type="button"
                role="tab"
                tabIndex={selected ? 0 : -1}
                aria-selected={selected}
                aria-controls="mood-range-editor"
                title={dotTitle}
                key={range.id}
                onClick={() => selectRange(range.id)}
                onKeyDown={(event) => handleScaleKeyDown(event, index)}
              >
                <span className="moodScaleDot" aria-hidden="true" />
                <strong>{range.label}</strong>
                <small>{range.min}～{range.max}</small>
                <span className="moodCoverageDots" aria-hidden="true">
                  <i className={hasBehavior ? "moodMicroDot behavior active" : "moodMicroDot behavior"} />
                  <i className={hasVoice ? "moodMicroDot voice active" : "moodMicroDot voice"} />
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <article
        className="moodRangeEditor"
        id="mood-range-editor"
        role="tabpanel"
        data-mood={selectedRange.id}
      >
        <header className="moodRangeEditorHeader">
          <div className="moodRangeTitleGroup">
            <div className="moodRangeStepper">
              <button
                className="iconButton moodStepBtn"
                type="button"
                disabled={selectedIndex <= 0}
                title="上一个心情区间"
                aria-label="切换到上一个心情区间"
                onClick={() => {
                  if (selectedIndex > 0) selectRange(petMoodRanges[selectedIndex - 1].id);
                }}
              >
                <ChevronLeft size={15} />
              </button>
              <button
                className="iconButton moodStepBtn"
                type="button"
                disabled={selectedIndex >= petMoodRanges.length - 1}
                title="下一个心情区间"
                aria-label="切换到下一个心情区间"
                onClick={() => {
                  if (selectedIndex < petMoodRanges.length - 1) selectRange(petMoodRanges[selectedIndex + 1].id);
                }}
              >
                <ChevronRight size={15} />
              </button>
            </div>
            <span className="moodRangeAccentDot" aria-hidden="true" />
            <h3>{selectedRange.label}</h3>
            <p>心情值 {selectedRange.min}～{selectedRange.max}</p>
            {isLiveRange ? <span className="moodLivePill">当前心情</span> : null}
          </div>
          <div className="moodRangeBadges" aria-label="当前区间配置状态">
            <span className={source || enterLine ? "ready" : ""}>
              {source || enterLine ? "已设触发表现" : "未设触发表现"}
            </span>
            <span className={voice ? "ready" : ""}>{voiceBadgeText}</span>
          </div>
        </header>

        <div className="moodRangeEditorBody">
          <section className="moodSettingBlock moodEnterSettingBlock" aria-labelledby="mood-enter-source-title">
            <div className="moodSettingHeading">
              <span className="editorStepBadge" aria-hidden="true">01</span>
              <div>
                <h4 id="mood-enter-source-title">进入区间时的表现</h4>
                <p>进入此区间时可自动播放动作或表情，并展示专属台词。</p>
              </div>
            </div>

            <div className="moodFieldLabel">
              <span className="moodFieldLabelRow"><span>动作或表情</span></span>
              <div className="moodSelectRow">
                <AppleSelect
                  value={sourceValue}
                  options={sourceOptions}
                  ariaLabel={`${selectedRange.label}进入区间时的表现`}
                  onChange={(value) =>
                    updateRange(selectedRange.id, {
                      enterSource: value
                        ? pet.expressionSources?.find(
                            (item) => `${item.sourceKind}:${item.sourceFileName}:${String(item.runtimeName ?? "")}` === value
                          )
                        : undefined
                    })
                  }
                />
                <button
                  className="secondaryAction moodActionPreviewBtn"
                  type="button"
                  disabled={!source}
                  title={source ? "在桌宠窗口预览此动作或表情" : "请先选择动作或表情"}
                  aria-label={source ? `预览${selectedRange.label}区间的进入表现` : "预览进入表现，请先选择动作或表情"}
                  onClick={() => {
                    if (!source) return;
                    void window.desktopPet?.mood
                      .previewEnterSource({ petId: pet.id, rangeId: selectedRange.id, source })
                      .then((preview) => {
                        if (!preview.ok) setResult({ ok: false, message: preview.message ?? "预览失败。" });
                      });
                  }}
                >
                  <Play size={13} aria-hidden="true" />
                  <span>预览</span>
                </button>
              </div>
            </div>

            <label className="moodFieldLabel">
              <span className="moodFieldLabelRow">
                <span>触发台词</span>
                {enterLine ? <small className="moodCharCount">{enterLine.length}/300</small> : null}
              </span>
              <textarea
                className="moodTextField moodMultiLineField"
                rows={2}
                value={enterLine}
                maxLength={300}
                placeholder="例如：我会慢慢平静下来的。"
                onChange={(event) => {
                  const text = event.target.value;
                  updateRange(selectedRange.id, {
                    enterLine: text
                      ? typeof enterLineValue === "object"
                        ? { ...enterLineValue, text }
                        : text
                      : undefined
                  });
                }}
              />
            </label>

            {enterLine ? (
              <div className={`moodPresetVoiceBar ${presetStatusKey}`}>
                <span className="moodPresetVoiceInfo">
                  <i className="moodPresetVoiceDot" aria-hidden="true" />
                  <span>{presetStatusText}</span>
                </span>
                <div className="moodPresetVoiceActions">
                  {canPreviewPresetVoice && presetEnterTarget ? (
                    <button
                      className="moodInlineLinkBtn"
                      type="button"
                      disabled={loadingPreview === "preset"}
                      onClick={() =>
                        void playBase64Audio(
                          "preset",
                          () => window.desktopPet?.presetVoice.preview({ petId: pet.id, targetId: presetEnterTarget.targetId }),
                          "预设语音播放失败，请重新生成后再试。"
                        )
                      }
                    >
                      {loadingPreview === "preset" ? (
                        <LoaderCircle size={13} className="moodSpin" aria-hidden="true" />
                      ) : playingPreview === "preset" ? (
                        <Square size={11} aria-hidden="true" />
                      ) : (
                        <Play size={12} aria-hidden="true" />
                      )}
                      <span>{playingPreview === "preset" ? "停止" : "试听"}</span>
                    </button>
                  ) : null}
                  {onOpenPresetVoice ? (
                    <button
                      className="moodInlineLinkBtn accent"
                      type="button"
                      onClick={onOpenPresetVoice}
                    >
                      <span>{canPreviewPresetVoice ? "去管理" : "前往生成"}</span>
                      <ArrowRight size={12} aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}
          </section>

          <section className="moodSettingBlock" aria-labelledby="mood-voice-title">
            <div className="moodSettingHeading">
              <span className="editorStepBadge" aria-hidden="true">02</span>
              <div>
                <h4 id="mood-voice-title">区间语音参考</h4>
                <p>为此心情配置专属声音，未设置时自动沿用相近语气。</p>
              </div>
            </div>

            <div className={voice ? (needsReferenceText ? "moodVoiceFile ready warning" : "moodVoiceFile ready") : "moodVoiceFile"}>
              <span aria-hidden="true">{voice ? <Volume2 size={18} /> : <FileAudio size={18} />}</span>
              <div>
                <strong>{voice ? voice.referenceAudio : "尚未添加专属参考音频"}</strong>
                <small>{voiceCardSubtext}</small>
              </div>
              <div className="moodVoiceActions">
                {voice ? (
                  <button
                    className={playingPreview === "reference" ? "secondaryAction moodAudioPreviewBtn playing" : "secondaryAction moodAudioPreviewBtn"}
                    type="button"
                    disabled={loadingPreview === "reference"}
                    title={playingPreview === "reference" ? "停止试听" : "试听此区间参考音频"}
                    aria-label={playingPreview === "reference" ? `停止试听${selectedRange.label}区间参考音频` : `试听${selectedRange.label}区间参考音频`}
                    onClick={() =>
                      void playBase64Audio(
                        "reference",
                        () => window.desktopPet?.mood.previewRangeVoice({ petId: pet.id, rangeId: selectedRange.id }),
                        "参考音频播放失败，请重新添加后再试。"
                      )
                    }
                  >
                    {loadingPreview === "reference" ? (
                      <LoaderCircle size={13} className="moodSpin" aria-hidden="true" />
                    ) : playingPreview === "reference" ? (
                      <Square size={11} aria-hidden="true" />
                    ) : (
                      <Play size={12} aria-hidden="true" />
                    )}
                    <span>{playingPreview === "reference" ? "停止" : "试听"}</span>
                  </button>
                ) : null}
                <button className="secondaryAction" type="button" onClick={() => void importVoice(selectedRange.id)}>
                  {voice ? "更换" : "添加音频"}
                </button>
                {voice ? (
                  <button
                    className="iconButton"
                    type="button"
                    title="移除此区间参考音频"
                    aria-label={`移除${selectedRange.label}区间参考音频`}
                    onClick={() => void removeVoice(selectedRange.id)}
                  >
                    <Trash2 size={15} />
                  </button>
                ) : null}
              </div>
            </div>

            <label className="moodFieldLabel">
              <span className="moodFieldLabelRow">
                <span>参考文本</span>
                {referenceTextValue ? <small className="moodCharCount">{referenceTextValue.length}/500</small> : null}
              </span>
              <textarea
                className="moodTextField moodMultiLineField moodReferenceText"
                rows={2}
                value={referenceTextValue}
                maxLength={500}
                placeholder="填写参考音频中实际说出的内容"
                onChange={(event) => {
                  const referenceText = event.target.value;
                  setVoiceTexts((current) => ({ ...current, [selectedRange.id]: referenceText }));
                  setResult(undefined);
                  if (voice) updateRange(selectedRange.id, { voiceOverride: { ...voice, referenceText } });
                }}
              />
            </label>
          </section>
        </div>
      </article>

      {!voiceConnected ? (
        <p className="settingsHint moodConnectionHint">
          <Volume2 size={15} aria-hidden="true" />
          声音模型尚未连接。你仍可先完成配置，连接声音模型后自动生效。
        </p>
      ) : null}
      <PanelSaveActions
        onSave={() => void save()}
        saving={saving}
        disabled={!dirty}
        disabledReason={!dirty ? "没有待保存修改" : undefined}
        result={result}
      />
    </section>
  );
}
