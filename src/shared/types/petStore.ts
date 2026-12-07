import type { PetPackageImportBeginResult } from "./petPackage";

export type PetStoreMode = "server" | "static-oss" | "disabled";
export type PetStoreSort = "popular" | "latest";
export type PetStoreModelType = "live2d" | "vrm" | "glb";
export type PetStoreModelFormat = "" | "cubism2" | "cubism4" | "vrm" | "glb";
export type PetStoreModelTypeFilter = "" | PetStoreModelType | "3d";

export interface PetStoreEndpointConfig {
  schemaVersion: 1;
  updatedAt: string;
  mode: PetStoreMode;
  notice?: string;
  server?: {
    apiBase: string;
    telemetryEnabled: boolean;
    activeKeyId: string;
  };
  staticCatalog?: {
    url: string;
  };
}

export interface PetStoreItemSummary {
  slug: string;
  name: string;
  version: string;
  summary: string;
  description: string;
  author: string;
  licenseNote: string;
  tags: string[];
  modelType: PetStoreModelType;
  modelFormat?: PetStoreModelFormat;
  fileSize: number;
  requiresAi: boolean;
  requiresGptSoVits: boolean;
  hasCustomTheme: boolean;
  minAppVersion: string;
  downloadCount: number;
  hasCover: boolean;
  updatedAt: string;
}

export interface PetStoreListRequest {
  q?: string;
  tag?: string;
  modelType?: PetStoreModelTypeFilter;
  sort?: PetStoreSort;
  page?: number;
  pageSize?: number;
  refresh?: boolean;
}

export interface PetStoreListResult {
  ok: boolean;
  mode?: PetStoreMode;
  appVersion?: string;
  notice?: string;
  message?: string;
  total: number;
  page: number;
  pageSize: number;
  items: PetStoreItemSummary[];
}

export interface PetStoreCoverResult {
  ok: boolean;
  dataUrl?: string;
}

export type PetStoreDownloadStage =
  | "ticket"
  | "downloading"
  | "verifying"
  | "importing"
  | "done"
  | "canceled"
  | "failed";

export interface PetStoreCachedPackage {
  slug: string;
  version: string;
  petName: string;
  fileSize: number;
  downloadedAt: string;
}

export interface PetStoreDownloadProgress {
  operationId: string;
  slug: string;
  petName?: string;
  version?: string;
  stage: PetStoreDownloadStage;
  downloadedBytes: number;
  totalBytes: number;
  percent?: number;
  bytesPerSecond?: number;
  status: "running" | "success" | "failed" | "canceled";
  message?: string;
}

export interface PetStoreStateSnapshot {
  activeDownload?: PetStoreDownloadProgress;
  cachedPackages: PetStoreCachedPackage[];
}

export interface PetStoreDownloadRequest {
  slug: string;
}

export interface PetStoreInstallCachedRequest {
  slug: string;
}

export interface PetStoreDeleteCacheRequest {
  slug?: string;
}

export interface PetStoreDeleteCacheResult {
  ok: boolean;
  deletedCount: number;
  cachedPackages: PetStoreCachedPackage[];
}

export interface PetStoreDownloadResult {
  ok: boolean;
  canceled?: boolean;
  message: string;
  cached?: PetStoreCachedPackage;
  importResult?: PetPackageImportBeginResult;
}

export interface PetStoreCancelDownloadRequest {
  operationId?: string;
}

export type UpdateTelemetryEventType =
  | "check"
  | "available"
  | "download_start"
  | "download_ok"
  | "download_fail"
  | "download_cancel"
  | "updated";
