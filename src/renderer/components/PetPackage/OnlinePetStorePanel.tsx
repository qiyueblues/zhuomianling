import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpCircle,
  Bot,
  Box,
  CloudOff,
  Download,
  Layers,
  LoaderCircle,
  Palette,
  RefreshCw,
  Search,
  Sparkles,
  Volume2,
  XCircle
} from "lucide-react";
import type { PetPackageImportBeginResult } from "../../../shared/types/petPackage";
import type {
  PetStoreDownloadProgress,
  PetStoreItemSummary,
  PetStoreMode,
  PetStoreModelType,
  PetStoreSort
} from "../../../shared/types/petStore";
import { isAppVersionSupported } from "../../../shared/validation/petStore";

const PAGE_SIZE = 10;

function getModelBadgeInfo(modelType?: PetStoreModelType): { label: string; is3d: boolean } {
  if (modelType === "vrm") return { label: "3D · VRM", is3d: true };
  if (modelType === "glb") return { label: "3D · GLB", is3d: true };
  return { label: "Live2D", is3d: false };
}

function formatBytes(value = 0): string {
  if (value < 1024) return `${value} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let amount = value;
  let index = -1;
  do {
    amount /= 1024;
    index += 1;
  } while (amount >= 1024 && index < units.length - 1);
  return `${amount.toFixed(amount >= 100 ? 0 : 1)} ${units[index]}`;
}

export function toFriendlyStoreError(raw?: string): string {
  const message = (raw ?? "").trim();
  if (!message) {
    return "暂时无法加载桌宠库，请稍后重试。";
  }
  if (/过期|时间偏差/.test(message)) {
    return "安全校验未通过，请确认电脑系统时间准确后重试。";
  }
  if (/签名|哈希|SHA-256|清单|不匹配|不一致|标识无效|格式无效|缺少下载信息/.test(message)) {
    return "文件或数据校验未通过，请刷新列表后重新尝试。";
  }
  if (/入口配置|票据|静态桌宠|HTTP\s*\d+|fetch|timeout|network|ECONN|ENOTFOUND|abort/i.test(message)) {
    return "暂时无法连接在线桌宠库，请检查网络后稍后重试。";
  }
  return message;
}

export function OnlinePetStorePanel({
  disabled,
  onDownloadedImportReady,
  onDownloadingChange
}: {
  disabled: boolean;
  onDownloadedImportReady: (result: PetPackageImportBeginResult) => void;
  onDownloadingChange: (downloading: boolean, operationId?: string) => void;
}): JSX.Element {
  const [queryInput, setQueryInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [sort, setSort] = useState<PetStoreSort>("popular");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<PetStoreMode | undefined>();
  const [appVersion, setAppVersion] = useState("");
  const [notice, setNotice] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [items, setItems] = useState<PetStoreItemSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [covers, setCovers] = useState<Record<string, string>>({});
  const [downloadingSlug, setDownloadingSlug] = useState<string | undefined>();
  const [downloadProgress, setDownloadProgress] = useState<PetStoreDownloadProgress | undefined>();
  const requestedCoversRef = useRef(new Set<string>());
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    const unsubscribe = window.desktopPet?.petStore.onDownloadProgress((next) => {
      if (!aliveRef.current) return;
      setDownloadProgress(next);
      if (next.status === "running") {
        onDownloadingChange(true, next.operationId);
      } else {
        onDownloadingChange(false);
      }
    });
    return () => {
      aliveRef.current = false;
      unsubscribe?.();
    };
  }, [onDownloadingChange]);

  const loadCatalog = useCallback(async (opts?: { refresh?: boolean }) => {
    const api = window.desktopPet?.petStore;
    if (!api) {
      setError("在线桌宠库暂时不可用，请稍后再试。");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(undefined);
    try {
      const result = await api.list({
        q: appliedQuery,
        sort,
        page,
        pageSize: PAGE_SIZE,
        refresh: opts?.refresh
      });
      if (!aliveRef.current) return;
      setMode(result.mode);
      if (result.appVersion) setAppVersion(result.appVersion);
      setNotice(result.notice);
      if (!result.ok) {
        setError(toFriendlyStoreError(result.message));
        setItems([]);
        setTotal(0);
        return;
      }
      setItems(result.items);
      setTotal(result.total);
    } catch (reason: unknown) {
      if (!aliveRef.current) return;
      setError(toFriendlyStoreError(reason instanceof Error ? reason.message : undefined));
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, [appliedQuery, page, sort]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  useEffect(() => {
    const api = window.desktopPet?.petStore;
    if (!api) return;
    for (const item of items) {
      if (!item.hasCover || requestedCoversRef.current.has(item.slug)) continue;
      requestedCoversRef.current.add(item.slug);
      void api.getCover(item.slug).then((res) => {
        if (aliveRef.current && res.ok && res.dataUrl) {
          setCovers((prev) => ({ ...prev, [item.slug]: res.dataUrl! }));
        }
      }).catch(() => undefined);
    }
  }, [items]);

  const handleDownload = async (slug: string): Promise<void> => {
    const api = window.desktopPet?.petStore;
    if (!api || downloadingSlug || disabled) return;
    setDownloadingSlug(slug);
    setError(undefined);
    setDownloadProgress({
      operationId: "",
      slug,
      stage: "ticket",
      downloadedBytes: 0,
      totalBytes: 0,
      status: "running"
    });
    onDownloadingChange(true);
    try {
      const result = await api.downloadAndImport({ slug });
      if (!aliveRef.current) return;
      if (!result.ok || !result.importResult) {
        if (!result.canceled) {
          setError(toFriendlyStoreError(result.message || "下载失败，请稍后重试。"));
        }
        return;
      }
      onDownloadedImportReady(result.importResult);
    } catch (reason: unknown) {
      if (aliveRef.current) {
        setError(toFriendlyStoreError(reason instanceof Error ? reason.message : "下载失败，请稍后重试。"));
      }
    } finally {
      if (aliveRef.current) {
        setDownloadingSlug(undefined);
        onDownloadingChange(false);
      }
    }
  };

  const handleCancelDownload = async (): Promise<void> => {
    await window.desktopPet?.petStore.cancelDownload({
      operationId: downloadProgress?.operationId || undefined
    }).catch(() => undefined);
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const stageText: Record<string, string> = {
    ticket: "正在准备下载…",
    downloading: "正在下载桌宠…",
    verifying: "正在核对文件完整性…",
    importing: "正在准备导入…"
  };

  const downloadRatio = Math.max(0, Math.min(1, downloadProgress?.percent ?? 0));

  return (
    <div className="petStorePanel">
      <div className="petStoreToolbar">
        <form
          className="petStoreSearchForm"
          onSubmit={(event) => {
            event.preventDefault();
            setPage(1);
            setAppliedQuery(queryInput.trim());
          }}
        >
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            value={queryInput}
            disabled={Boolean(downloadingSlug)}
            placeholder="搜索桌宠名称或特点…"
            onChange={(event) => setQueryInput(event.target.value)}
          />
          <button className="petStoreSearchButton" type="submit" disabled={loading || Boolean(downloadingSlug)}>
            搜索
          </button>
        </form>

        <div className="petStoreSortGroup" role="group" aria-label="排序方式">
          <button
            type="button"
            className={`petStoreSortButton${sort === "popular" ? " active" : ""}`}
            disabled={loading || Boolean(downloadingSlug)}
            onClick={() => {
              setPage(1);
              setSort("popular");
            }}
          >
            热门
          </button>
          <button
            type="button"
            className={`petStoreSortButton${sort === "latest" ? " active" : ""}`}
            disabled={loading || Boolean(downloadingSlug)}
            onClick={() => {
              setPage(1);
              setSort("latest");
            }}
          >
            最新
          </button>
        </div>

        <button
          type="button"
          className="petStoreRefreshButton"
          aria-label="刷新在线桌宠库"
          title="刷新列表"
          disabled={loading || Boolean(downloadingSlug)}
          onClick={() => {
            requestedCoversRef.current.clear();
            void loadCatalog({ refresh: true });
          }}
        >
          <RefreshCw size={16} className={loading ? "spin" : undefined} />
        </button>
      </div>

      {downloadProgress && downloadProgress.status === "running" ? (
        <div className="petStoreDownloadBanner" role="status">
          <div className="petStoreDownloadHeader">
            <div>
              <LoaderCircle size={16} className="spin" />
              <strong>{stageText[downloadProgress.stage] ?? "正在准备…"}</strong>
              {downloadProgress.percent !== undefined ? (
                <span className="petStoreDownloadPercent">{Math.round(downloadRatio * 100)}%</span>
              ) : null}
            </div>
            <button
              type="button"
              className="secondaryAction"
              onClick={() => void handleCancelDownload()}
            >
              取消下载
            </button>
          </div>
          {downloadProgress.percent !== undefined ? (
            <svg className="petStoreProgressSvg" viewBox="0 0 200 8" preserveAspectRatio="none" aria-hidden="true">
              <rect x="0" y="0" width="200" height="8" rx="4" fill="rgba(23, 102, 194, 0.14)" />
              <rect x="0" y="0" width={Math.max(8, Math.round(downloadRatio * 200))} height="8" rx="4" fill="#007aff" />
            </svg>
          ) : null}
          <div className="petStoreDownloadMeta">
            <span>
              {downloadProgress.totalBytes > 0
                ? `${formatBytes(downloadProgress.downloadedBytes)} / ${formatBytes(downloadProgress.totalBytes)}`
                : "连接中，马上开始…"}
            </span>
            <span>
              {downloadProgress.bytesPerSecond
                ? `${formatBytes(downloadProgress.bytesPerSecond)}/s`
                : ""}
            </span>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="packageError" role="alert">
          <XCircle size={18} />
          <span>{error}</span>
        </div>
      ) : null}

      {loading ? (
        <div className="petStoreStateCard" role="status">
          <span className="petStoreStateHalo">
            <LoaderCircle size={24} className="spin" />
          </span>
          <strong>正在加载桌宠库</strong>
          <p>正在为你获取可下载的桌宠，请稍候…</p>
        </div>
      ) : mode === "disabled" ? (
        <div className="petStoreStateCard">
          <span className="petStoreStateHalo">
            <CloudOff size={24} />
          </span>
          <strong>在线桌宠库正在维护</strong>
          <p>{notice ?? "请稍后再来逛逛，你也可以切换到上方「本地导入」安装电脑里的桌宠。"}</p>
        </div>
      ) : !items.length ? (
        <div className="petStoreStateCard">
          <span className="petStoreStateHalo">
            <Sparkles size={24} />
          </span>
          <strong>{appliedQuery ? "没有找到相关桌宠" : "暂时还没有可下载的桌宠"}</strong>
          <p>
            {appliedQuery
              ? "换个关键词试试，或清空搜索看看全部桌宠。"
              : "稍后再来看看，也可以切换到上方「本地导入」安装电脑里的桌宠。"}
          </p>
          {appliedQuery ? (
            <button
              type="button"
              className="secondaryAction"
              onClick={() => {
                setQueryInput("");
                setAppliedQuery("");
                setPage(1);
              }}
            >
              查看全部桌宠
            </button>
          ) : null}
        </div>
      ) : (
        <>
          <div className="petStoreGrid">
            {items.map((item) => {
              const coverSrc = covers[item.slug];
              const isCurrent = downloadingSlug === item.slug;
              const modelBadge = getModelBadgeInfo(item.modelType);
              const supported = isAppVersionSupported(appVersion, item.minAppVersion);
              return (
                <article key={item.slug} className="petStoreCard">
                  <div className="petStoreCover" aria-hidden="true">
                    {coverSrc ? (
                      <img src={coverSrc} alt="" />
                    ) : (
                      <span>{item.name.slice(0, 2).toUpperCase()}</span>
                    )}
                  </div>

                  <div className="petStoreInfo">
                    <div className="petStoreTitleRow">
                      <strong>{item.name}</strong>
                      <span className="petStoreVersion">v{item.version}</span>
                    </div>
                    {item.summary ? <p className="petStoreSummary">{item.summary}</p> : null}
                    <div className="petStoreBadges">
                      <span className={`petStoreBadge ${modelBadge.is3d ? "model3d" : "model2d"}`}>
                        {modelBadge.is3d ? <Box size={12} /> : <Layers size={12} />}
                        {modelBadge.label}
                      </span>
                      {!supported ? (
                        <span className="petStoreBadge warn">
                          <ArrowUpCircle size={12} /> 需 v{item.minAppVersion}+
                        </span>
                      ) : null}
                      {item.requiresAi ? (
                        <span className="petStoreBadge req"><Bot size={12} /> 支持 AI 聊天</span>
                      ) : null}
                      {item.requiresGptSoVits ? (
                        <span className="petStoreBadge req"><Volume2 size={12} /> 含角色语音</span>
                      ) : null}
                      {item.hasCustomTheme ? (
                        <span className="petStoreBadge theme"><Palette size={12} /> 含专属主题</span>
                      ) : null}
                      {item.tags.slice(0, 4).map((tag) => (
                        <span key={tag} className="petStoreBadge">{tag}</span>
                      ))}
                    </div>
                    <div className="petStoreMetaLine">
                      <span>大小：{formatBytes(item.fileSize)}</span>
                      <span>{item.downloadCount} 次下载</span>
                    </div>
                  </div>

                  <div className="petStoreCardActions">
                    <button
                      type="button"
                      className="primaryAction"
                      disabled={disabled || Boolean(downloadingSlug) || !supported}
                      title={
                        !supported
                          ? `当前版本 v${appVersion}，该桌宠需要 v${item.minAppVersion} 及以上版本，请先更新桌面灵`
                          : undefined
                      }
                      onClick={() => void handleDownload(item.slug)}
                    >
                      {!supported ? (
                        <ArrowUpCircle size={15} />
                      ) : isCurrent ? (
                        <LoaderCircle size={15} className="spin" />
                      ) : (
                        <Download size={15} />
                      )}
                      {!supported ? "需更新版本" : isCurrent ? "下载中…" : "下载安装"}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          {totalPages > 1 ? (
            <div className="petStorePagination">
              <span>共 {total} 只桌宠 · 第 {page} / {totalPages} 页</span>
              <div>
                <button
                  type="button"
                  className="secondaryAction"
                  disabled={page <= 1 || loading || Boolean(downloadingSlug)}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  上一页
                </button>
                <button
                  type="button"
                  className="secondaryAction"
                  disabled={page >= totalPages || loading || Boolean(downloadingSlug)}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  下一页
                </button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
