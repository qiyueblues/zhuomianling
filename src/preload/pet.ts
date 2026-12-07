import { contextBridge, ipcRenderer } from "electron";
import type {
  AiChatStreamCancelRequest,
  AiChatStreamCancelResult,
  AiChatStreamEvent,
  AiChatStreamRequest,
  AiChatStreamStartResult
} from "../shared/types/ai";
import type { PetDefinition } from "../shared/types/pet";
import type {
  SpeechStreamAudioChunk,
  SpeechStreamResultEvent,
  SpeechStreamStartRequest,
  SpeechStreamStartResult,
  SpeechStreamStopRequest,
  TextToSpeechRequest,
  TextToSpeechResponse,
  TextToSpeechStopRequest,
  TextToSpeechStopResponse
} from "../shared/types/speech";
import type {
  DesktopPetPayload,
  PetWindowCloseOptions,
  PetWindowCursorPoint,
  PetWindowDragPoint,
  PetWindowScaleResult,
  PetWindowSourcePreviewEvent,
  PetWindowState
} from "../shared/types/window";
import type { MoodMutationResult, PetMoodDisplayState, PetMoodMeterPosition, PetMoodRangeEnteredEvent } from "../shared/types/mood";
import type { SystemMoodEvent } from "../shared/mood";
import type { PresetVoicePreviewRequest, PresetVoicePreviewResult } from "../shared/types/presetVoice";
import type {
  ScreenAwarenessAvailability,
  ScreenCaptureSessionRequest,
  ScreenCaptureSessionResult,
  ScreenFrameRequest,
  ScreenFrameResult,
  ScreenMonitorReplyStatusRequest,
  ScreenMonitorRuntimeState,
  ScreenVisionReplyEvent,
  ScreenVisionTimingRequest,
  ScreenSourceSummary
} from "../shared/types/screen";

const petDesktopApi = {
  mood: {
    getDisplayState: () => ipcRenderer.invoke("mood:get-display-state") as Promise<PetMoodDisplayState>,
    reportSystemEvent: (event: SystemMoodEvent) => ipcRenderer.invoke("mood:report-system-event", event) as Promise<MoodMutationResult>,
    saveMeterPosition: (position: PetMoodMeterPosition) => ipcRenderer.invoke("mood:save-meter-position", position) as Promise<void>,
    onDisplayStateChanged: (callback: (state: PetMoodDisplayState) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: PetMoodDisplayState): void => callback(state);
      ipcRenderer.on("mood:display-state-changed", listener);
      return () => ipcRenderer.off("mood:display-state-changed", listener);
    },
    onRangeEntered: (callback: (entry: PetMoodRangeEnteredEvent) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, entry: PetMoodRangeEnteredEvent): void => callback(entry);
      ipcRenderer.on("mood:range-entered", listener);
      return () => ipcRenderer.off("mood:range-entered", listener);
    }
  },
  petConfig: {
    onChanged: (callback: (pet?: PetDefinition) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, pet?: PetDefinition): void => {
        callback(pet);
      };

      ipcRenderer.on("pet-config:changed", listener);
      return () => {
        ipcRenderer.off("pet-config:changed", listener);
      };
    }
  },
  aiChat: {
    stream: (request: AiChatStreamRequest) =>
      ipcRenderer.invoke("ai-chat:stream", request) as Promise<AiChatStreamStartResult>,
    cancel: (request?: AiChatStreamCancelRequest) =>
      ipcRenderer.invoke("ai-chat:cancel", request) as Promise<AiChatStreamCancelResult>,
    onStreamEvent: (callback: (event: AiChatStreamEvent) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, result: AiChatStreamEvent): void => {
        callback(result);
      };

      ipcRenderer.on("ai-chat:stream-event", listener);
      return () => {
        ipcRenderer.off("ai-chat:stream-event", listener);
      };
    }
  },
  screenMonitor: {
    getAvailability: () =>
      ipcRenderer.invoke("screen-vision:pet-availability") as Promise<ScreenAwarenessAvailability>,
    listSources: () =>
      ipcRenderer.invoke("screen-vision:list-sources") as Promise<ScreenSourceSummary[]>,
    start: (request: ScreenCaptureSessionRequest) =>
      ipcRenderer.invoke("screen-vision:start", request) as Promise<ScreenCaptureSessionResult>,
    frame: (request: ScreenFrameRequest) =>
      ipcRenderer.invoke("screen-vision:frame", request) as Promise<ScreenFrameResult>,
    onReplyEvent: (callback: (event: ScreenVisionReplyEvent) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, result: ScreenVisionReplyEvent): void => {
        callback(result);
      };

      ipcRenderer.on("screen-vision:reply-event", listener);
      return () => {
        ipcRenderer.off("screen-vision:reply-event", listener);
      };
    },
    timing: (request: ScreenVisionTimingRequest) => {
      ipcRenderer.send("screen-vision:timing", request);
    },
    reportReplyStatus: (request: ScreenMonitorReplyStatusRequest) => {
      ipcRenderer.send("screen-vision:reply-status", request);
    },
    stop: (request: { petId: string; sessionId?: string }) =>
      ipcRenderer.invoke("screen-vision:stop", request) as Promise<{ ok: boolean; message: string }>,
    getState: () =>
      ipcRenderer.invoke("screen-vision:get-state") as Promise<ScreenMonitorRuntimeState>
  },
  textToSpeech: {
    speak: (request: TextToSpeechRequest) =>
      ipcRenderer.invoke("text-to-speech:speak", request) as Promise<TextToSpeechResponse>,
    stop: (request?: TextToSpeechStopRequest) =>
      ipcRenderer.invoke("text-to-speech:stop", request) as Promise<TextToSpeechStopResponse>
  },
  presetVoice: {
    load: (request: PresetVoicePreviewRequest) =>
      ipcRenderer.invoke("preset-voice:load-runtime", request) as Promise<PresetVoicePreviewResult>
  },
  speechStream: {
    start: (request: SpeechStreamStartRequest) =>
      ipcRenderer.invoke("speech-stream:start", request) as Promise<SpeechStreamStartResult>,
    audio: (chunk: SpeechStreamAudioChunk) => ipcRenderer.send("speech-stream:audio", chunk),
    stop: (request: SpeechStreamStopRequest) => ipcRenderer.send("speech-stream:stop", request),
    onResult: (callback: (event: SpeechStreamResultEvent) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, result: SpeechStreamResultEvent): void => {
        callback(result);
      };

      ipcRenderer.on("speech-stream:result", listener);
      return () => {
        ipcRenderer.off("speech-stream:result", listener);
      };
    }
  },
  petWindow: {
    close: (options?: PetWindowCloseOptions) =>
      ipcRenderer.invoke("pet-window:close", options) as Promise<PetWindowState>,
    toggleClickThrough: () =>
      ipcRenderer.invoke("pet-window:toggle-click-through") as Promise<PetWindowState>,
    setClickThroughControlInteractive: (value: boolean) =>
      ipcRenderer.invoke("pet-window:set-click-through-control-interactive", value) as Promise<PetWindowState>,
    setPointerInteractive: (value: boolean) => {
      ipcRenderer.send("pet-window:set-pointer-interactive", value);
    },
    startDrag: (point: PetWindowDragPoint) =>
      ipcRenderer.invoke("pet-window:start-drag", point) as Promise<void>,
    moveDrag: (point: PetWindowDragPoint) =>
      ipcRenderer.invoke("pet-window:move-drag", point) as Promise<void>,
    endDrag: () => ipcRenderer.invoke("pet-window:end-drag") as Promise<void>,
    setDesktopScale: (scale: number) =>
      ipcRenderer.invoke("pet-window:set-desktop-scale", scale) as Promise<PetWindowScaleResult>,
    getState: () => ipcRenderer.invoke("pet-window:get-state") as Promise<PetWindowState>,
    consumePendingSourcePreview: () =>
      ipcRenderer.invoke("pet-window:consume-pending-source-preview") as Promise<
        PetWindowSourcePreviewEvent | undefined
      >,
    completeSourcePreview: (id: number) =>
      ipcRenderer.invoke("pet-window:complete-source-preview", id) as Promise<void>,
    getPayload: () =>
      ipcRenderer.invoke("pet-window:get-payload") as Promise<DesktopPetPayload | undefined>,
    onStateChanged: (callback: (state: PetWindowState) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: PetWindowState): void => {
        callback(state);
      };

      ipcRenderer.on("pet-window:state-changed", listener);
      return () => {
        ipcRenderer.off("pet-window:state-changed", listener);
      };
    },
    onCursorMoved: (callback: (point: PetWindowCursorPoint) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, point: PetWindowCursorPoint): void => {
        callback(point);
      };

      ipcRenderer.on("pet-window:cursor-moved", listener);
      return () => {
        ipcRenderer.off("pet-window:cursor-moved", listener);
      };
    },
    onCloseEffect: (callback: () => void) => {
      const listener = (): void => {
        callback();
      };

      ipcRenderer.on("pet-window:play-close-effect", listener);
      return () => {
        ipcRenderer.off("pet-window:play-close-effect", listener);
      };
    },
    onSourcePreview: (callback: (preview: PetWindowSourcePreviewEvent) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, preview: PetWindowSourcePreviewEvent): void => {
        callback(preview);
      };

      ipcRenderer.on("pet-window:preview-source", listener);
      return () => {
        ipcRenderer.off("pet-window:preview-source", listener);
      };
    }
  }
};

contextBridge.exposeInMainWorld("desktopPet", petDesktopApi);

export type PetDesktopPetApi = typeof petDesktopApi;
