import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpCircle,
  Bot,
  Box,
  CheckCircle2,
  CloudOff,
  Download,
  HardDrive,
  Layers,
  LoaderCircle,
  PackageCheck,
  Palette,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Volume2,
  X,
  XCircle
} from "lucide-react";
import type {
  PetStoreCachedPackage,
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
  onInstallCached
}: {
  disabled: boolean;
  onInstallCached: (slug: string) => Promise<void>;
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
  const [cachedPackages, setCachedPackages] = useState<PetStoreCachedPackage[]>([]);
  const [downloadProgress, setDownloadProgress] = useState<PetStoreDownloadProgress | undefined>();
  const [installingSlug, setInstallingSlug] = useState<string | undefined>();
  const [deletingCacheKey, setDeletingCacheKey] = useState<string | undefined>();
  const requestedCoversRef = useRef(new Set<string>());
  const aliveRef = useRef(true);

  const cachedBySlug = useMemo(() => {
    const map: Record<string, PetStoreCachedPackage> = {};
    for (const pkg of cachedPackages) {
      map[pkg.slug] = pkg;
    }
    return map;
  }, [cachedPackages]);

  const totalCachedBytes = useMemo(
    () => cachedPackages.reduce((sum, pkg) => sum + pkg.fileSize, 0),
    [cachedPackages]
  );

  const refreshStoreState = useCallback(async () => {
    const api = window.desktopPet?.petStore;
    if (!api?.getState) return;
    try {
      const snapshot = await api.getState();
      if (!aliveRef.current) return;
      setCachedPackages(snapshot.cachedPackages ?? []);
      setDownloadProgress(snapshot.activeDownload?.status === "running" ? snapshot.activeDownload : undefined);
    } catch {
      // Keep current state when snapshot fetch fails transiently.
    }
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    void refreshStoreState();
    const unsubscribe = window.desktopPet?.petStore.onDownloadProgress((next) => {
      if (!aliveRef.current) return;
      if (next.status === "running") {
        setDownloadProgress(next);
        return;
      }
      setDownloadProgress(undefined);
      if (next.status === "success") {
        setError(undefined);
        void refreshStoreState();
      } else if (next.status === "failed" && next.message) {
        setError(toFriendlyStoreError(next.message));
      }
    });
    return () => {
      aliveRef.current = false;
      unsubscribe?.();
    };
  }, [refreshStoreState]);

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

  const isDownloading = downloadProgress?.status === "running";
  const downloadingSlug = isDownloading ? downloadProgress.slug : undefined;

  const handleDownload = async (item: PetStoreItemSummary): Promise<void> => {
    const api = window.desktopPet?.petStore;
    if (!api || isDownloading || disabled) return;
    setError(undefined);
    setDownloadProgress({
      operationId: "",
      slug: item.slug,
      petName: item.name,
      version: item.version,
      stage: "ticket",
      downloadedBytes: 0,
      totalBytes: item.fileSize,
      status: "running"
    });
    try {
      const result = await api.download({ slug: item.slug });
      if (!aliveRef.current) return;
      if (!result.ok) {
        setDownloadProgress(undefined);
        if (!result.canceled) {
          setError(toFriendlyStoreError(result.message || "下载失败，请稍后重试。"));
        }
        return;
      }
      setDownloadProgress(undefined);
      await refreshStoreState();
    } catch (reason: unknown) {
      if (aliveRef.current) {
        setDownloadProgress(undefined);
        setError(toFriendlyStoreError(reason instanceof Error ? reason.message : "下载失败，请稍后重试。"));
      }
    }
  };

  const handleInstallCached = async (slug: string): Promise<void> => {
    if (disabled || installingSlug || downloadingSlug === slug) return;
    setError(undefined);
    setInstallingSlug(slug);
    try {
      await onInstallCached(slug);
    } catch (reason: unknown) {
      if (aliveRef.current) {
        setError(toFriendlyStoreError(reason instanceof Error ? reason.message : "准备安装失败，请稍后重试。"));
      }
    } finally {
      if (aliveRef.current) {
        setInstallingSlug(undefined);
        void refreshStoreState();
      }
    }
  };

  const handleDeleteCache = async (slug?: string): Promise<void> => {
    const api = window.desktopPet?.petStore;
    if (!api?.deleteCache || deletingCacheKey) return;
    const key = slug ?? "__all__";
    setDeletingCacheKey(key);
    try {
      const res = await api.deleteCache(slug ? { slug } : undefined);
      if (aliveRef.current && res.ok) {
        setCachedPackages(res.cachedPackages);
      }
    } finally {
      if (aliveRef.current) setDeletingCacheKey(undefined);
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
    verifying: "正在核对文件完整性…"
  };

  const downloadRatio = Math.max(0, Math.min(1, downloadProgress?.percent ?? 0));
  const activePetName = downloadProgress?.petName
    || items.find((item) => item.slug === downloadProgress?.slug)?.name
    || downloadProgress?.slug
    || "桌宠";

  const hasPendingSearch = queryInput.trim() !== appliedQuery;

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
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            value={queryInput}
            placeholder="搜索桌宠名称或特点…"
            aria-label="搜索桌宠名称或特点"
            onChange={(event) => {
              const nextValue = event.target.value;
              setQueryInput(nextValue);
              if (!nextValue.trim() && appliedQuery) {
                setPage(1);
                setAppliedQuery("");
              }
            }}
          />
          {queryInput ? (
            <button
              type="button"
              className="petStoreSearchClear"
              aria-label="清空搜索"
              onClick={() => {
                setQueryInput("");
                if (appliedQuery) {
                  setPage(1);
                  setAppliedQuery("");
                }
              }}
            >
              <X size={13} aria-hidden="true" />
            </button>
          ) : null}
          <button
            className={`petStoreSearchButton${hasPendingSearch ? " hasPending" : ""}`}
            type="submit"
            disabled={loading}
          >
            搜索
          </button>
        </form>

        <div className="petStoreToolbarControls">
          <div className="petStoreSortGroup" role="group" aria-label="排序方式">
            <button
              type="button"
              aria-pressed={sort === "popular"}
              className={`petStoreSortButton${sort === "popular" ? " active" : ""}`}
              disabled={loading}
              onClick={() => {
                setPage(1);
                setSort("popular");
              }}
            >
              热门
            </button>
            <span className="petStoreSortDivider" aria-hidden="true" />
            <button
              type="button"
              aria-pressed={sort === "latest"}
              className={`petStoreSortButton${sort === "latest" ? " active" : ""}`}
              disabled={loading}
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
            disabled={loading}
            onClick={() => {
              requestedCoversRef.current.clear();
              void loadCatalog({ refresh: true });
              void refreshStoreState();
            }}
          >
            <RefreshCw size={15} className={loading ? "spin" : undefined} />
          </button>
        </div>
      </div>

      <div className="petStoreScrollArea">
        {downloadProgress && downloadProgress.status === "running" ? (
          <div className="petStoreDownloadBanner" role="status">
            <div className="petStoreDownloadHeader">
              <div>
                <LoaderCircle size={15} className="spin" />
                <strong>{stageText[downloadProgress.stage] ?? "正在准备…"} · {activePetName}</strong>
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
              <svg className="petStoreProgressSvg" viewBox="0 0 200 6" preserveAspectRatio="none" aria-hidden="true">
                <rect x="0" y="0" width="200" height="6" rx="3" fill="rgba(23, 102, 194, 0.14)" />
                <rect x="0" y="0" width={Math.max(8, Math.round(downloadRatio * 200))} height="6" rx="3" fill="#007aff" />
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
                  ? `${formatBytes(downloadProgress.bytesPerSecond)}/s · 关闭窗口后会在后台继续下载`
                  : "关闭窗口后会在后台继续下载"}
              </span>
            </div>
          </div>
        ) : null}

        {cachedPackages.length > 0 ? (
          <div className="petStoreCacheBar" role="status">
            <div className="petStoreCacheSummary">
              <HardDrive size={14} aria-hidden="true" />
              <span>
                已缓存 {cachedPackages.length} 个桌宠包（{formatBytes(totalCachedBytes)}），安装完成后自动清理
              </span>
            </div>
            <button
              type="button"
              className="petStoreCacheClearButton"
              disabled={Boolean(deletingCacheKey) || Boolean(installingSlug)}
              onClick={() => void handleDeleteCache()}
            >
              清理全部缓存
            </button>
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
            <p>{notice ?? "请稍后再来逛逛，你也可以切换到右上角「本地导入」安装电脑里的桌宠。"}</p>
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
                : "稍后再来看看，也可以切换到右上角「本地导入」安装电脑里的桌宠。"}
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
                const isCurrentDownload = downloadingSlug === item.slug;
                const isCurrentInstall = installingSlug === item.slug;
                const modelBadge = getModelBadgeInfo(item.modelType);
                const supported = isAppVersionSupported(appVersion, item.minAppVersion);
                const cached = cachedBySlug[item.slug];
                const isCachedCurrent = Boolean(cached && cached.version === item.version);
                const isCachedOutdated = Boolean(cached && cached.version !== item.version);
                const visibleTags = item.tags.slice(0, 3);
                const hasCapabilities = item.requiresAi || item.requiresGptSoVits || item.hasCustomTheme || visibleTags.length > 0;
                return (
                  <article
                    key={item.slug}
                    className={`petStoreCard${isCurrentDownload ? " isDownloading" : isCachedCurrent ? " isCached" : ""}`}
                  >
                    <div className={`petStoreCover${coverSrc ? " hasImage" : item.hasCover ? " isLoading" : ""}`} aria-hidden="true">
                      {coverSrc ? (
                        <img src={coverSrc} alt="" loading="lazy" decoding="async" />
                      ) : (
                        <span className="petStoreCoverFallback">{item.name.slice(0, 2).toUpperCase()}</span>
                      )}
                      <div className="petStoreCoverChips">
                        <span className={`petStoreCoverTag${modelBadge.is3d ? " is3d" : ""}`}>
                          {modelBadge.is3d ? <Box size={11} /> : <Layers size={11} />}
                          {modelBadge.label}
                        </span>
                        {!supported ? (
                          <span className="petStoreCoverStatus warn">
                            <ArrowUpCircle size={11} /> 需 v{item.minAppVersion}+
                          </span>
                        ) : isCurrentDownload ? (
                          <span className="petStoreCoverStatus downloading">
                            <LoaderCircle size={11} className="spin" />
                            {downloadProgress?.percent !== undefined ? `${Math.round(downloadRatio * 100)}%` : "下载中"}
                          </span>
                        ) : isCachedCurrent ? (
                          <span className="petStoreCoverStatus cached">
                            <CheckCircle2 size={11} /> 已下载
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <header className="petStoreCardHeader">
                      <h3 title={item.name}>{item.name}</h3>
                      <span className="petStoreVersion">v{item.version}</span>
                    </header>

                    <div className="petStoreCardContent">
                      {item.summary ? (
                        <p className="petStoreSummary" title={item.summary}>{item.summary}</p>
                      ) : null}
                      {hasCapabilities ? (
                        <div className="petStoreBadges">
                          {item.requiresAi ? (
                            <span className="petStoreBadge ai"><Bot size={11.5} aria-hidden="true" /> AI 聊天</span>
                          ) : null}
                          {item.requiresGptSoVits ? (
                            <span className="petStoreBadge voice"><Volume2 size={11.5} aria-hidden="true" /> 角色语音</span>
                          ) : null}
                          {item.hasCustomTheme ? (
                            <span className="petStoreBadge theme"><Palette size={11.5} aria-hidden="true" /> 专属主题</span>
                          ) : null}
                          {visibleTags.map((tag) => (
                            <span key={tag} className="petStoreBadge">{tag}</span>
                          ))}
                        </div>
                      ) : null}
                    </div>

                    <footer className="petStoreCardFooter">
                      <div className="petStoreMetaLine">
                        <span>{formatBytes(item.fileSize)}</span>
                        <span className="petStoreMetaDot" aria-hidden="true">·</span>
                        <span>{item.downloadCount} 次下载</span>
                      </div>
                      <div className="petStoreCardActions">
                        {!supported ? (
                          <button
                            type="button"
                            className="primaryAction"
                            disabled
                            title={`当前版本 v${appVersion}，该桌宠需要 v${item.minAppVersion} 及以上版本，请先更新桌面灵`}
                          >
                            <ArrowUpCircle size={14} />
                            需更新
                          </button>
                        ) : isCachedCurrent && !isCurrentDownload ? (
                          <>
                            <button
                              type="button"
                              className="petStoreCacheRemoveButton"
                              aria-label={`删除 ${item.name} 的本地缓存`}
                              title="删除已下载的缓存以释放空间"
                              disabled={disabled || Boolean(installingSlug) || deletingCacheKey === item.slug}
                              onClick={() => void handleDeleteCache(item.slug)}
                            >
                              <Trash2 size={13.5} />
                            </button>
                            <button
                              type="button"
                              className="primaryAction petStoreInstallButton"
                              disabled={disabled || Boolean(installingSlug)}
                              onClick={() => void handleInstallCached(item.slug)}
                            >
                              {isCurrentInstall ? <LoaderCircle size={14} className="spin" /> : <PackageCheck size={14} />}
                              {isCurrentInstall ? "准备中…" : "立即安装"}
                            </button>
                          </>
                        ) : (
                          <>
                            {isCachedOutdated && !isCurrentDownload ? (
                              <button
                                type="button"
                                className="petStoreCacheRemoveButton"
                                aria-label={`删除 ${item.name} 的旧版缓存`}
                                title="删除旧版缓存以释放空间"
                                disabled={disabled || Boolean(installingSlug) || deletingCacheKey === item.slug}
                                onClick={() => void handleDeleteCache(item.slug)}
                              >
                                <Trash2 size={13.5} />
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="primaryAction"
                              disabled={disabled || isDownloading || Boolean(installingSlug)}
                              onClick={() => void handleDownload(item)}
                            >
                              {isCurrentDownload ? <LoaderCircle size={14} className="spin" /> : <Download size={14} />}
                              {isCurrentDownload ? "下载中…" : isCachedOutdated ? "更新" : "下载"}
                            </button>
                          </>
                        )}
                      </div>
                    </footer>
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
                    disabled={page <= 1 || loading}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    上一页
                  </button>
                  <button
                    type="button"
                    className="secondaryAction"
                    disabled={page >= totalPages || loading}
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
    </div>
  );
}
