import type { ScreenVisionFailureCode } from "./types/screen";

const screenVisionFailureMessages: Record<ScreenVisionFailureCode, string> = {
  "vision-unavailable": "请先开启视觉功能并完成模型检测。",
  "screen-source-unavailable": "没有找到可用的屏幕画面。",
  "capture-failed": "截屏失败，请重试。",
  "frame-encoding-failed": "截图处理失败，未能发送。",
  "frame-transfer-failed": "截图发送失败，请重试。",
  "frame-invalid": "截图数据异常，请重试。",
  "session-invalid": "当前识屏已失效，请重新开始。",
  "request-canceled": "已取消识屏。",
  "provider-authentication": "视觉服务鉴权失败，请检查 API Key。",
  "provider-rate-limit": "视觉服务请求过于频繁，请稍后再试。",
  "provider-network": "无法连接视觉服务或请求超时，请检查网络。",
  "provider-server": "视觉服务暂时不可用，请稍后再试。",
  "provider-unsupported": "当前模型不支持识别图片，或服务拒绝了本次请求。",
  "visual-uncertain": "画面信息不够清晰，暂时没看出来。",
  "response-empty": "视觉服务没有返回内容，请重试。",
  "response-invalid": "视觉服务返回的内容无法识别，请重试。",
  unknown: "识屏失败，请稍后再试。"
};

export function getScreenVisionFailureMessage(code: ScreenVisionFailureCode): string {
  return screenVisionFailureMessages[code];
}

export class ScreenVisionRequestError extends Error {
  public readonly code: ScreenVisionFailureCode;

  public constructor(code: ScreenVisionFailureCode, message = getScreenVisionFailureMessage(code)) {
    super(message);
    this.name = "ScreenVisionRequestError";
    this.code = code;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function isScreenVisionRequestError(value: unknown): value is ScreenVisionRequestError {
  return value instanceof ScreenVisionRequestError;
}
