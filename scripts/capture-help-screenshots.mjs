import electronPath from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDirectory, "..");
const rendererRoot = path.join(projectRoot, "dist", "renderer");
const outputDir = path.join(projectRoot, "src", "renderer", "help", "images");

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff"
};

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
        let relativePath = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, "");
        if (!relativePath) relativePath = "index.html";
        const resolved = path.resolve(rootDir, relativePath);
        if (!resolved.startsWith(rootDir)) {
          res.writeHead(403);
          res.end("Forbidden");
          return;
        }
        const data = await fs.readFile(resolved);
        const ext = path.extname(resolved).toLowerCase();
        res.writeHead(200, { "Content-Type": mimeTypes[ext] || "application/octet-stream" });
        res.end(data);
      } catch {
        res.writeHead(404);
        res.end("Not found");
      }
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("Unexpected server address"));
        return;
      }
      resolve({ server, baseUrl: `http://127.0.0.1:${address.port}` });
    });
  });
}

function buildMainPreloadSource() {
  return `"use strict";
const { contextBridge, ipcRenderer } = require("electron");

function svgDataUrl(svg) {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg.trim());
}

const mascotAvatarSvg = svgDataUrl(\`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ece8ff"/>
      <stop offset="100%" stop-color="#d7f6ed"/>
    </linearGradient>
    <linearGradient id="body" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#f2f0ff"/>
    </linearGradient>
  </defs>
  <rect width="128" height="128" rx="30" fill="url(#bg)"/>
  <circle cx="64" cy="22" r="5" fill="#6b5ce7"/>
  <rect x="62" y="25" width="4" height="12" rx="2" fill="#6b5ce7"/>
  <rect x="28" y="36" width="72" height="58" rx="28" fill="url(#body)" stroke="#6b5ce7" stroke-width="5"/>
  <circle cx="48" cy="63" r="6" fill="#4f3fc5"/>
  <circle cx="80" cy="63" r="6" fill="#4f3fc5"/>
  <ellipse cx="39" cy="73" rx="6" ry="3.5" fill="#ffb8cc" opacity="0.8"/>
  <ellipse cx="89" cy="73" rx="6" ry="3.5" fill="#ffb8cc" opacity="0.8"/>
  <path d="M56 74 Q64 81 72 74" fill="none" stroke="#4f3fc5" stroke-width="4" stroke-linecap="round"/>
</svg>\`);

const helperAvatarSvg = svgDataUrl(\`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <defs>
    <linearGradient id="bg2" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#dff6ff"/>
      <stop offset="100%" stop-color="#e5f9ef"/>
    </linearGradient>
  </defs>
  <rect width="128" height="128" rx="30" fill="url(#bg2)"/>
  <circle cx="64" cy="64" r="34" fill="#ffffff" stroke="#2d8cf0" stroke-width="5"/>
  <circle cx="51" cy="61" r="5.5" fill="#2d8cf0"/>
  <circle cx="77" cy="61" r="5.5" fill="#2d8cf0"/>
  <path d="M55 74 Q64 80 73 74" fill="none" stroke="#2d8cf0" stroke-width="4" stroke-linecap="round"/>
</svg>\`);

const stagePreviewSvg = svgDataUrl(\`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 520">
  <defs>
    <radialGradient id="aura" cx="50%" cy="46%" r="48%">
      <stop offset="0%" stop-color="#b9adff" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#b9adff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="head" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#f4f2ff"/>
    </linearGradient>
    <linearGradient id="cloak" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#8b7dff"/>
      <stop offset="100%" stop-color="#5cc8af"/>
    </linearGradient>
  </defs>
  <circle cx="210" cy="240" r="190" fill="url(#aura)"/>
  <ellipse cx="210" cy="456" rx="92" ry="18" fill="#6b5ce7" opacity="0.12"/>
  <path d="M132 420 C138 330 162 296 210 296 C258 296 282 330 288 420 Z" fill="url(#cloak)" opacity="0.92"/>
  <path d="M168 308 Q210 338 252 308" fill="none" stroke="#ffffff" stroke-width="6" stroke-linecap="round" opacity="0.75"/>
  <circle cx="210" cy="86" r="10" fill="#6b5ce7"/>
  <rect x="206" y="92" width="8" height="24" rx="4" fill="#6b5ce7"/>
  <rect x="112" y="114" width="196" height="162" rx="76" fill="url(#head)" stroke="#6b5ce7" stroke-width="7"/>
  <circle cx="168" cy="192" r="13" fill="#4f3fc5"/>
  <circle cx="164" cy="187" r="4" fill="#ffffff"/>
  <circle cx="252" cy="192" r="13" fill="#4f3fc5"/>
  <circle cx="248" cy="187" r="4" fill="#ffffff"/>
  <ellipse cx="146" cy="218" rx="14" ry="8" fill="#ffb3c8" opacity="0.72"/>
  <ellipse cx="274" cy="218" rx="14" ry="8" fill="#ffb3c8" opacity="0.72"/>
  <path d="M192 222 Q210 238 228 222" fill="none" stroke="#4f3fc5" stroke-width="6.5" stroke-linecap="round"/>
  <circle cx="102" cy="186" r="18" fill="#efeaff" stroke="#6b5ce7" stroke-width="5"/>
  <circle cx="318" cy="186" r="18" fill="#efeaff" stroke="#6b5ce7" stroke-width="5"/>
</svg>\`);

const storeCover1 = svgDataUrl(\`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
  <defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ebe8ff"/><stop offset="100%" stop-color="#daf6ef"/></linearGradient></defs>
  <rect width="240" height="240" rx="28" fill="url(#g1)"/>
  <circle cx="120" cy="118" r="58" fill="#fff" stroke="#6b5ce7" stroke-width="6"/>
  <circle cx="100" cy="112" r="7" fill="#4f3fc5"/><circle cx="140" cy="112" r="7" fill="#4f3fc5"/>
  <path d="M107 132 Q120 142 133 132" fill="none" stroke="#4f3fc5" stroke-width="5" stroke-linecap="round"/>
</svg>\`);

const storeCover2 = svgDataUrl(\`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
  <defs><linearGradient id="g2" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#e3f1ff"/><stop offset="100%" stop-color="#f2e9ff"/></linearGradient></defs>
  <rect width="240" height="240" rx="28" fill="url(#g2)"/>
  <rect x="66" y="68" width="108" height="104" rx="32" fill="#fff" stroke="#3b82f6" stroke-width="6"/>
  <circle cx="102" cy="114" r="7" fill="#2563eb"/><circle cx="138" cy="114" r="7" fill="#2563eb"/>
  <path d="M108 134 H132" fill="none" stroke="#2563eb" stroke-width="5" stroke-linecap="round"/>
</svg>\`);

const storeCover3 = svgDataUrl(\`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
  <defs><linearGradient id="g3" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#fff0e5"/><stop offset="100%" stop-color="#ffe7f2"/></linearGradient></defs>
  <rect width="240" height="240" rx="28" fill="url(#g3)"/>
  <polygon points="120,56 176,166 64,166" fill="#fff" stroke="#ec4899" stroke-width="6" stroke-linejoin="round"/>
  <circle cx="107" cy="126" r="6" fill="#db2777"/><circle cx="133" cy="126" r="6" fill="#db2777"/>
</svg>\`);

const storeCover4 = svgDataUrl(\`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
  <defs><linearGradient id="g4" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#e7f8ef"/><stop offset="100%" stop-color="#e4f3ff"/></linearGradient></defs>
  <rect width="240" height="240" rx="28" fill="url(#g4)"/>
  <circle cx="120" cy="120" r="56" fill="#fff" stroke="#10b981" stroke-width="6"/>
  <path d="M98 114 Q104 106 110 114 M130 114 Q136 106 142 114" fill="none" stroke="#059669" stroke-width="5" stroke-linecap="round"/>
  <path d="M108 134 Q120 144 132 134" fill="none" stroke="#059669" stroke-width="5" stroke-linecap="round"/>
</svg>\`);

const sampleSources = [
  { sourceFileName: "idle_01.motion3.json", runtimeName: "Idle", sourceKind: "motion", description: "轻轻晃动并眨眼的日常待机" },
  { sourceFileName: "wave_hello.motion3.json", runtimeName: "Tap", sourceKind: "motion", description: "开心挥手打招呼" },
  { sourceFileName: "nod_agree.motion3.json", runtimeName: "Tap", sourceKind: "motion", description: "认真点头回应你的话" },
  { sourceFileName: "shy_look.motion3.json", runtimeName: "Tap", sourceKind: "motion", description: "略微害羞地移开视线" },
  { sourceFileName: "happy.exp3.json", runtimeName: "happy", sourceKind: "expression", description: "笑眼弯弯的开心神情" },
  { sourceFileName: "shy.exp3.json", runtimeName: "shy", sourceKind: "expression", description: "脸颊微红、有些不好意思" },
  { sourceFileName: "focus.exp3.json", runtimeName: "focus", sourceKind: "expression", description: "认真倾听或思考的专注神情" },
  { sourceFileName: "surprised.exp3.json", runtimeName: "surprised", sourceKind: "expression", description: "睁大眼睛表示惊讶" }
];

const samplePets = [
  {
    schemaVersion: 1,
    id: "pet-demo-1",
    name: "小灵灵",
    description: "安静温柔的桌面学习伙伴，支持识屏、语音和记忆书。",
    modelPath: "/demo/xiaoling/model.model3.json",
    avatar: "灵",
    avatarImage: mascotAvatarSvg,
    previewImage: stagePreviewSvg,
    personaPrompt: "你是小灵灵，住在用户桌面上的轻声陪伴型桌宠。说话自然简洁、带一点温柔的关心，不要太长篇大论。用户专注学习或工作时安静陪在旁边，被问到屏幕内容或日常话题时认真给出帮助。",
    personaSettings: { chatLanguage: "zh", replyLength: "medium" },
    voiceInputSettings: {
      provider: "tencent-asr",
      hasCredentials: true,
      connected: true,
      autoEndEnabled: true,
      silenceSeconds: 1.0,
      volumeThreshold: 0.18,
      continuousConversationEnabled: true
    },
    voiceModelSettings: {
      enabled: true,
      connected: true,
      modelVersion: "v5turbo",
      gptSoVitsRootPath: "D:\\\\AI-Models\\\\GPT-SoVITS",
      sovitsModelPath: "D:\\\\AI-Models\\\\GPT-SoVITS\\\\models\\\\example_voice.pth",
      gptModelPath: "D:\\\\AI-Models\\\\GPT-SoVITS\\\\models\\\\example_gpt.ckpt",
      referenceAudioPath: "D:\\\\AI-Models\\\\GPT-SoVITS\\\\ref\\\\example_3s.wav",
      referenceText: "今天也要记得按时休息一下哦。",
      referenceLanguage: "zh",
      language: "zh",
      playMode: "sentence",
      inferenceDevice: "cuda",
      halfPrecision: true,
      syncTextWithVoice: true
    },
    live2dSettings: {
      format: "cubism4-5",
      entryFileName: "model.model3.json",
      textureCount: 2,
      motionCount: 16,
      expressionCount: 8
    },
    uiSettings: {
      theme: "soft",
      clickThroughOpacity: 0.45,
      cursorFollowEnabled: true,
      desktopScale: 1
    },
    memorySettings: {
      onboardingCompleted: true,
      recallEnabled: true,
      autoCaptureEnabled: true,
      recallLimit: 5,
      contextBudgetChars: 2048,
      retainSources: false
    },
    screenAwarenessSettings: {
      enabled: true,
      mode: "quiet",
      persistentCaptureEnabled: false
    },
    moodSettings: {
      ranges: {
        calm: {
          enterSource: sampleSources[0],
          enterLine: { id: "mood-calm-1", text: "我会一直在桌面陪着你的。" }
        },
        pleasant: {
          enterSource: sampleSources[4],
          enterLine: { id: "mood-pleasant-1", text: "今天的心情真不错呢！" },
          voiceOverride: {
            referenceAudio: "pleasant_sample.wav",
            referenceText: "好耶，这件事顺利完成了！"
          }
        }
      }
    },
    capabilities: { chat: true, voiceInput: true, voiceOutput: true, subtitles: true },
    details: {
      role: "桌面陪伴与学习助手",
      personality: "语气温柔、简洁克制，会在专注工作时安静陪伴，需要时及时回应。",
      scenes: ["桌面陪伴", "学习工作", "文本聊天", "任务提醒"],
      features: []
    },
    expressions: {
      greeting: "Tap",
      happy: "happy",
      shy: "shy",
      focus: "focus"
    },
    expressionDescriptions: {
      greeting: "打招呼或刚出现时挥手回应",
      happy: "收到好消息或夸奖时露出笑颜",
      shy: "被连续点击或夸奖时有点不好意思",
      focus: "思考问题或看屏幕时进入专注状态"
    },
    expressionSourceKinds: {
      greeting: "motion",
      happy: "expression",
      shy: "expression",
      focus: "expression"
    },
    expressionSourceFiles: {
      greeting: "wave_hello.motion3.json",
      happy: "happy.exp3.json",
      shy: "shy.exp3.json",
      focus: "focus.exp3.json"
    },
    expressionSources: sampleSources,
    eventSettings: {
      ready: { source: sampleSources[1], showSubtitle: true },
      click: { source: sampleSources[4], showSubtitle: true },
      rapidClick: { source: sampleSources[5], showSubtitle: true, sourceDurationMs: 2800 },
      drag: { source: sampleSources[6], showSubtitle: true }
    },
    lines: {
      ready: [{ id: "line-ready-1", text: "我来啦，今天也一起加油吧。" }, { id: "line-ready-2", text: "需要帮忙的话，随时叫我就好。" }],
      click: [{ id: "line-click-1", text: "嗯？我在听呢。" }, { id: "line-click-2", text: "有什么想聊的吗？" }],
      rapidClick: [{ id: "line-rapid-1", text: "哇，点得有点太快啦！" }],
      drag: [{ id: "line-drag-1", text: "好，我换个位置陪你。" }]
    },
    isLocal: true
  },
  {
    schemaVersion: 1,
    id: "pet-demo-2",
    name: "星野",
    description: "偏爱深夜编程与音乐练习的冷静系搭档。",
    modelPath: "/demo/hoshino/model.model3.json",
    avatar: "星",
    avatarImage: helperAvatarSvg,
    previewImage: stagePreviewSvg,
    personaPrompt: "你是星野，冷静理性的桌面助手。",
    personaSettings: { chatLanguage: "zh", replyLength: "short" },
    capabilities: { chat: true, voiceInput: false, voiceOutput: false, subtitles: true },
    details: {
      role: "编程与效率搭档",
      personality: "冷静简练，逻辑清晰。",
      scenes: ["学习工作", "音乐练习"],
      features: []
    },
    uiSettings: { theme: "minimal", clickThroughOpacity: 0.4, cursorFollowEnabled: true, desktopScale: 1 },
    memorySettings: { onboardingCompleted: true, recallEnabled: false, autoCaptureEnabled: false, recallLimit: 5, contextBudgetChars: 2048, retainSources: false },
    isLocal: true
  }
];

const memoryRecords = [
  {
    id: "mem-1",
    petId: "pet-demo-1",
    chapter: "about_you",
    memoryType: "profile",
    content: "用户平时喜欢在晚上开启安静模式一边听轻音乐一边整理笔记。",
    tags: ["作息", "习惯"],
    important: true,
    origin: "automatic",
    sourceTime: "2026-12-01T21:30:00.000Z",
    sourceAvailable: true,
    createdAt: "2026-12-01T21:32:00.000Z",
    updatedAt: "2026-12-01T21:32:00.000Z",
    revision: 1
  },
  {
    id: "mem-2",
    petId: "pet-demo-1",
    chapter: "preferences_habits",
    memoryType: "behavior",
    content: "回答问题时更希望先给结论和步骤，再补充注意事项。",
    tags: ["偏好", "沟通风格"],
    important: false,
    origin: "manual",
    sourceTime: "2026-12-03T14:15:00.000Z",
    sourceAvailable: false,
    createdAt: "2026-12-03T14:15:00.000Z",
    updatedAt: "2026-12-03T14:15:00.000Z",
    revision: 1
  },
  {
    id: "mem-3",
    petId: "pet-demo-1",
    chapter: "important_events",
    memoryType: "event",
    content: "一起完成了桌面灵新版本的功能体验与常用界面配置。",
    tags: ["里程碑"],
    important: true,
    origin: "automatic",
    sourceTime: "2026-12-05T19:00:00.000Z",
    sourceAvailable: true,
    createdAt: "2026-12-05T19:02:00.000Z",
    updatedAt: "2026-12-05T19:02:00.000Z",
    revision: 1
  },
  {
    id: "mem-4",
    petId: "pet-demo-1",
    chapter: "relationships_goals",
    memoryType: "knowledge",
    content: "本月计划每周保持三次英语口语和写作练习。",
    tags: ["目标", "学习"],
    important: false,
    origin: "automatic",
    sourceTime: "2026-12-06T10:00:00.000Z",
    sourceAvailable: false,
    createdAt: "2026-12-06T10:01:00.000Z",
    updatedAt: "2026-12-06T10:01:00.000Z",
    revision: 1
  }
];

const storeItems = [
  {
    slug: "demo-xiaoling",
    name: "小灵灵 · 官方示例版",
    version: "1.2.0",
    summary: "内置软糖风格主题与基础动作映射，适合初次体验桌面灵。",
    description: "轻量流畅的桌面陪伴示例，含多套日常待机与问候表情。",
    author: "桌面灵社区",
    licenseNote: "MIT",
    tags: ["陪伴", "入门推荐"],
    modelType: "live2d",
    modelFormat: "cubism4",
    fileSize: 6420000,
    requiresAi: true,
    requiresGptSoVits: false,
    hasCustomTheme: true,
    minAppVersion: "1.5.0",
    downloadCount: 1280,
    hasCover: true,
    updatedAt: "2026-12-05T08:00:00.000Z"
  },
  {
    slug: "demo-study-bot",
    name: "番茄钟助手",
    version: "1.0.4",
    summary: "极简学习向搭档，搭配专注提示台词与安静观察配置。",
    description: "适合办公与复习场景的极简风桌宠。",
    author: "示例作者",
    licenseNote: "CC-BY-4.0",
    tags: ["学习", "效率"],
    modelType: "live2d",
    modelFormat: "cubism4",
    fileSize: 4850000,
    requiresAi: true,
    requiresGptSoVits: true,
    hasCustomTheme: false,
    minAppVersion: "1.5.0",
    downloadCount: 842,
    hasCover: true,
    updatedAt: "2026-12-04T12:00:00.000Z"
  },
  {
    slug: "demo-pixel-buddy",
    name: "像素掌机灵",
    version: "1.1.0",
    summary: "复古像素风外观，附带游戏氛围对话设定与预设台词。",
    description: "像素风界面与快捷互动配置。",
    author: "PixelLab",
    licenseNote: "MIT",
    tags: ["游戏", "像素风"],
    modelType: "vrm",
    modelFormat: "vrm",
    fileSize: 11200000,
    requiresAi: true,
    requiresGptSoVits: false,
    hasCustomTheme: true,
    minAppVersion: "1.6.0",
    downloadCount: 615,
    hasCover: true,
    updatedAt: "2026-12-03T15:30:00.000Z"
  },
  {
    slug: "demo-mint-notes",
    name: "薄荷手账精灵",
    version: "1.0.1",
    summary: "柔和手账风界面，适合日常灵感记录与记忆整理。",
    description: "内置温和鼓励向人设与心情区间配置。",
    author: "MintStudio",
    licenseNote: "MIT",
    tags: ["手账", "治愈"],
    modelType: "live2d",
    modelFormat: "cubism2",
    fileSize: 5180000,
    requiresAi: true,
    requiresGptSoVits: false,
    hasCustomTheme: true,
    minAppVersion: "1.5.0",
    downloadCount: 493,
    hasCover: true,
    updatedAt: "2026-12-02T09:20:00.000Z"
  }
];

const storeCovers = {
  "demo-xiaoling": storeCover1,
  "demo-study-bot": storeCover2,
  "demo-pixel-buddy": storeCover3,
  "demo-mint-notes": storeCover4
};

let updateListeners = [];
let currentUpdateState = {
  mode: "installer",
  phase: "idle",
  currentVersion: "1.6.1",
  prompt: false
};

const api = {
  getAppVersion: async () => "1.6.2",
  appUpdate: {
    getState: async () => currentUpdateState,
    acknowledgeCompletion: async () => {},
    check: async () => {
      currentUpdateState = {
        mode: "installer",
        phase: "available",
        currentVersion: "1.6.1",
        latestVersion: "1.6.2",
        releaseNotes: "# 桌面灵 1.6.2\\n\\n## 在线桌宠库\\n- 入口升级为「获取桌宠」，整合在线桌宠库与本地导入。\\n- 支持关键词搜索、热门/最新切换与完整性校验。\\n\\n## 界面与体验焕新\\n- 优化主页预览布局，拆分独立 Live2D 与语音设置页。\\n- 支持悬停桌宠滚轮实时缩放、记忆书翻页动画。\\n\\n## 稳定性修复\\n- 改善屏幕观察状态提示与多项设置保存可靠性。",
        prompt: true
      };
      for (const cb of updateListeners) cb(currentUpdateState);
      return currentUpdateState;
    },
    download: async () => currentUpdateState,
    downloadGithub: async () => currentUpdateState,
    cancel: async () => currentUpdateState,
    dismiss: async () => {
      currentUpdateState = { ...currentUpdateState, prompt: false };
      return currentUpdateState;
    },
    ignoreVersion: async () => ({ ok: true }),
    install: async () => ({ ok: true }),
    openReleasePage: async () => ({ ok: true }),
    startupReady: () => {},
    onChanged: (cb) => {
      updateListeners.push(cb);
      return () => {
        updateListeners = updateListeners.filter((item) => item !== cb);
      };
    }
  },
  timedDiagnosticsTest: {
    getSnapshot: async () => ({ enabled: false, events: [] }),
    onEvent: () => () => {}
  },
  minimize: () => {},
  close: () => {},
  appWindow: {
    openLocalHelp: async () => ({ ok: true }),
    isShown: async () => true,
    revealStartupSurface: () => {},
    reportStartupTiming: () => {},
    onShown: () => () => {}
  },
  petConfig: {
    listLocal: async () => ({ ok: true, pets: samplePets, activePetId: "pet-demo-1" }),
    restoreBackup: async (petId) => ({ ok: true, message: "已恢复", pet: samplePets.find((p) => p.id === petId) }),
    importUiTheme: async () => ({ ok: false, canceled: true, message: "已取消" }),
    saveBasicInfo: async (draft) => ({ ok: true, message: "已保存", pet: { ...samplePets[0], ...draft } }),
    savePersona: async () => ({ ok: true, message: "已保存", pet: samplePets[0] }),
    saveExpressionMappings: async () => ({ ok: true, message: "已保存", pet: samplePets[0] }),
    saveEventSettings: async () => ({ ok: true, message: "已保存", pet: samplePets[0] }),
    saveUiSettings: async () => ({ ok: true, message: "已保存", pet: samplePets[0] }),
    saveVoiceInput: async () => ({ ok: true, message: "已保存", pet: samplePets[0] }),
    pickVoiceModelFile: async () => ({ ok: false, message: "未选择文件。" }),
    inspectVoiceModelResources: async () => ({
      reconciledDisconnected: false,
      root: { state: "valid", message: "目录完整可用" },
      sovits: { state: "valid", message: "文件可用" },
      gpt: { state: "valid", message: "文件可用" },
      referenceAudio: { state: "valid", message: "时长 4.2 秒，可用" }
    }),
    testVoiceModelConnection: async () => ({ ok: true, message: "连接成功" }),
    disconnectVoiceModel: async () => ({ ok: true, message: "已断开" }),
    saveVoiceModel: async () => ({ ok: true, message: "已保存", pet: samplePets[0] }),
    importAvatar: async () => ({ ok: false, message: "已取消" }),
    saveAvatarCrop: async () => ({ ok: true, avatarImage: mascotAvatarSvg }),
    saveLive2DPreviewSnapshot: async () => ({ ok: true, previewImage: stagePreviewSvg }),
    delete: async () => ({ ok: true, message: "已删除" }),
    onChanged: () => () => {}
  },
  mood: {
    getEditorState: async () => ({
      display: { value: 24, rangeId: "pleasant", label: "愉快" },
      settings: samplePets[0].moodSettings
    }),
    saveSettings: async () => ({ ok: true, message: "已保存", pet: samplePets[0] }),
    importRangeVoice: async () => ({ ok: false, canceled: true, message: "已取消" }),
    removeRangeVoice: async () => ({ ok: true, message: "已移除", pet: samplePets[0] }),
    previewRangeVoice: async () => ({ ok: false, message: "示例环境" }),
    previewEnterSource: async () => ({ ok: true })
  },
  presetVoice: {
    getOverview: async () => ({
      petId: "pet-demo-1",
      voiceConfigured: true,
      summary: { total: 6, ready: 4, missing: 2, stale: 0, invalid: 0, eventTotal: 4, moodTotal: 2 },
      targets: [
        {
          targetId: "t-1",
          kind: "event-line",
          groupId: "ready",
          groupLabel: "模型加载完成",
          event: "ready",
          text: "我来啦，今天也一起加油吧。",
          status: "ready",
          audio: { schemaVersion: 1, resourceId: "r1", sourceTextHash: "h1", spokenText: "我来啦，今天也一起加油吧。", language: "zh", mimeType: "audio/wav", voiceFingerprint: "vf", generatedAt: Date.now() }
        },
        {
          targetId: "t-2",
          kind: "event-line",
          groupId: "ready",
          groupLabel: "模型加载完成",
          event: "ready",
          text: "需要帮忙的话，随时叫我就好。",
          status: "ready",
          audio: { schemaVersion: 1, resourceId: "r2", sourceTextHash: "h2", spokenText: "需要帮忙的话，随时叫我就好。", language: "zh", mimeType: "audio/wav", voiceFingerprint: "vf", generatedAt: Date.now() }
        },
        {
          targetId: "t-3",
          kind: "event-line",
          groupId: "click",
          groupLabel: "点击模型",
          event: "click",
          text: "嗯？我在听呢。",
          status: "ready",
          audio: { schemaVersion: 1, resourceId: "r3", sourceTextHash: "h3", spokenText: "嗯？我在听呢。", language: "zh", mimeType: "audio/wav", voiceFingerprint: "vf", generatedAt: Date.now() }
        },
        {
          targetId: "t-4",
          kind: "event-line",
          groupId: "click",
          groupLabel: "点击模型",
          event: "click",
          text: "有什么想聊的吗？",
          status: "missing"
        },
        {
          targetId: "t-5",
          kind: "mood-enter-line",
          groupId: "pleasant",
          groupLabel: "愉快",
          moodRangeId: "pleasant",
          text: "今天的心情真不错呢！",
          status: "ready",
          audio: { schemaVersion: 1, resourceId: "r5", sourceTextHash: "h5", spokenText: "今天的心情真不错呢！", language: "zh", mimeType: "audio/wav", voiceFingerprint: "vf", generatedAt: Date.now() }
        },
        {
          targetId: "t-6",
          kind: "mood-enter-line",
          groupId: "calm",
          groupLabel: "平静",
          moodRangeId: "calm",
          text: "我会一直在桌面陪着你的。",
          status: "missing"
        }
      ]
    }),
    getTask: async () => undefined,
    start: async () => ({ ok: true, message: "已启动" }),
    cancel: async () => ({ ok: true, message: "已取消" }),
    preview: async () => ({ ok: false, message: "示例环境" }),
    deleteOne: async () => ({ ok: true, message: "已删除", removed: 1 }),
    deleteAll: async () => ({ ok: true, message: "已删除", removed: 0 }),
    onProgress: () => () => {}
  },
  live2dImport: {
    selectFolder: async () => ({
      ok: true,
      canceled: false,
      message: "模型资源检查通过，可以导入。",
      modelFormat: "cubism4-5",
      folderPath: "D:\\\\Live2D-Models\\\\DemoCharacter",
      entryFileName: "model.model3.json",
      textureCount: 2,
      motionCount: 16,
      expressionCount: 8,
      missingFiles: [],
      checks: [
        { id: "entry", label: "主配置文件", status: "ready", count: 1, message: "model.model3.json", files: ["model.model3.json"], missingFiles: [] },
        { id: "moc", label: "核心模型文件", status: "ready", count: 1, message: "model.moc3", files: ["model.moc3"], missingFiles: [] },
        { id: "textures", label: "贴图", status: "ready", count: 2, message: "2 个贴图文件已就绪", files: [], missingFiles: [] },
        { id: "motions", label: "动作", status: "ready", count: 16, message: "已扫描 16 个动作文件", files: [], missingFiles: [] },
        { id: "expressions", label: "表情", status: "ready", count: 8, message: "已扫描 8 个表情文件", files: [], missingFiles: [] }
      ]
    }),
    validateFolder: async () => ({ ok: false, message: "无效", checks: [], missingFiles: [], textureCount: 0, motionCount: 0, expressionCount: 0 }),
    generateEntry: async () => ({ ok: false, message: "无需补全" }),
    createPreviewModel: async () => ({ ok: false, message: "示例预览模式" }),
    importModel: async () => ({ ok: true, message: "导入成功", pet: samplePets[0] }),
    scanImportedSources: async () => ({
      ok: true,
      message: "已扫描 24 个动作 / 表情源文件。",
      petId: "pet-demo-1",
      sources: sampleSources.map((item) => ({
        kind: item.sourceKind,
        name: String(item.runtimeName || item.sourceFileName),
        file: item.sourceFileName,
        fileName: item.sourceFileName
      }))
    }),
    scanPreviewSources: async () => ({ ok: true, message: "扫描完成", sources: [] }),
    getDroppedFolderPath: () => ""
  },
  aiSettings: {
    list: async () => [],
    get: async (petId) => {
      if (petId === "new-pet") return undefined;
      return {
        petId,
        providerName: "OpenAI Compatible",
        baseUrl: "https://api.example.com/v1",
        model: "example-chat-vision",
        models: [
          { id: "example-chat-vision", name: "example-chat-vision" },
          { id: "example-chat-fast", name: "example-chat-fast" }
        ],
        hasApiKey: true,
        outputCapability: {
          baseUrl: "https://api.example.com/v1",
          model: "example-chat-vision",
          protocolTier: "full",
          confidence: "tested",
          streaming: true,
          checkedAt: "2026-12-07T06:00:00.000Z"
        }
      };
    },
    listModels: async () => ({ ok: true, message: "已获取可用模型。", models: [{ id: "example-chat-vision", name: "example-chat-vision" }] }),
    testOutput: async () => ({ ok: true, message: "测试通过" }),
    save: async () => ({ ok: true, test: { ok: true, message: "已保存" } })
  },
  screenVision: {
    getAvailability: async (petId) => ({
      petId,
      visionEnabled: true,
      persistentCaptureEnabled: false,
      mode: "quiet",
      chatModel: {
        petId,
        providerName: "OpenAI Compatible",
        baseUrl: "https://api.example.com/v1",
        model: "example-chat-vision",
        models: [{ id: "example-chat-vision", name: "example-chat-vision" }],
        hasApiKey: true
      },
      chatCapabilityState: "tested",
      independentCapabilityState: "untested",
      effectiveVisionCapabilityState: "tested",
      effectiveVisionModel: {
        kind: "chat",
        providerName: "OpenAI Compatible",
        baseUrl: "https://api.example.com/v1",
        model: "example-chat-vision",
        protocol: "openai-compatible"
      },
      canUseVision: true
    }),
    testCurrent: async () => ({ ok: true, message: "已验证支持图片理解。", checkedAt: new Date().toISOString(), state: "tested" }),
    listModels: async () => ({ ok: true, message: "已读取", checkedAt: new Date().toISOString(), models: [] }),
    testIndependent: async () => ({ ok: true, message: "已验证", checkedAt: new Date().toISOString(), state: "tested" }),
    saveIndependent: async () => ({ petId: "pet-demo-1", providerName: "OpenAI Compatible", baseUrl: "", model: "", models: [], hasApiKey: false }),
    saveSettings: async () => ({ ok: true, message: "已保存", pet: samplePets[0] })
  },
  petPackage: {
    inspectExport: async () => ({ ok: true, message: "可导出", estimatedBytes: 5120000, requirements: { ai: true, gptSoVits: false } }),
    export: async () => ({ ok: true, message: "导出成功" }),
    beginImport: async () => ({
      ok: true,
      message: "检查通过",
      sessionId: "demo-import-session",
      packageName: "demo-pet.zmling",
      petName: "示例伙伴",
      avatarDataUrl: mascotAvatarSvg,
      requirements: { ai: true, gptSoVits: true },
      contents: { live2d: true, avatar: true, voice: true, customTheme: true },
      reusableAiConnections: [
        { petId: "pet-demo-1", petName: "小灵灵", providerName: "OpenAI Compatible", baseUrl: "https://api.example.com/v1", model: "example-chat-vision" }
      ],
      reusableVoiceRoots: [
        { directoryPath: "D:\\\\AI-Models\\\\GPT-SoVITS", petNames: ["小灵灵"] }
      ]
    }),
    listImportAiModels: async () => ({ ok: true, providerName: "OpenAI Compatible", message: "成功", models: [{ id: "example-chat-vision", name: "example-chat-vision" }] }),
    testImportAi: async () => ({ ok: true, message: "连接成功" }),
    reuseImportAi: async () => ({ ok: true, message: "已复用" }),
    pickGptSoVitsRoot: async () => ({ ok: true, directoryPath: "D:\\\\AI-Models\\\\GPT-SoVITS", message: "已选择" }),
    testImportVoice: async () => ({ ok: true, message: "语音环境就绪" }),
    commitImport: async () => ({ ok: true, message: "安装成功", pet: samplePets[0] }),
    cancelImport: async () => ({ ok: true, message: "已取消" }),
    cancelOperation: async () => ({ ok: true }),
    onProgress: () => () => {}
  },
  petStore: {
    list: async (req = {}) => {
      const q = (req.q || "").trim().toLowerCase();
      const filtered = storeItems.filter((item) => !q || item.name.toLowerCase().includes(q) || item.summary.toLowerCase().includes(q));
      return {
        ok: true,
        mode: "server",
        appVersion: "1.6.2",
        total: filtered.length,
        page: 1,
        pageSize: 10,
        items: filtered
      };
    },
    getCover: async (slug) => ({ ok: Boolean(storeCovers[slug]), dataUrl: storeCovers[slug] }),
    getState: async () => ({
      cachedPackages: [
        { slug: "demo-mint-notes", version: "1.0.1", petName: "薄荷手账精灵", fileSize: 5180000, downloadedAt: "2026-12-06T08:00:00.000Z" }
      ]
    }),
    download: async () => ({ ok: false, canceled: true, message: "示例模式" }),
    installCached: async () => ({ ok: false, canceled: true, message: "示例模式" }),
    deleteCache: async () => ({ ok: true, deletedCount: 0, cachedPackages: [] }),
    downloadAndImport: async () => ({ ok: false, canceled: true, message: "示例模式" }),
    cancelDownload: async () => ({ ok: true }),
    onDownloadProgress: () => () => {}
  },
  memory: {
    getSummary: async () => ({
      ok: true,
      value: {
        total: 12,
        byChapter: { about_you: 3, preferences_habits: 3, important_events: 4, relationships_goals: 2 }
      }
    }),
    list: async (req = {}) => {
      const chapters = req.chapters;
      const items = chapters && chapters.length
        ? memoryRecords.filter((r) => chapters.includes(r.chapter))
        : memoryRecords;
      return { ok: true, value: { items } };
    },
    get: async ({ memoryId }) => ({ ok: true, value: memoryRecords.find((r) => r.id === memoryId) }),
    getSourceConversation: async () => ({ ok: true, value: undefined }),
    search: async () => ({ ok: true, value: { items: memoryRecords } }),
    create: async () => ({ ok: false, error: { code: "UNKNOWN", message: "示例模式" } }),
    update: async () => ({ ok: false, error: { code: "UNKNOWN", message: "示例模式" } }),
    forget: async () => ({ ok: false, error: { code: "UNKNOWN", message: "示例模式" } }),
    undoForget: async () => ({ ok: false, error: { code: "UNKNOWN", message: "示例模式" } }),
    clear: async () => ({ ok: false, error: { code: "UNKNOWN", message: "示例模式" } }),
    export: async () => ({ ok: false, error: { code: "UNKNOWN", message: "示例模式" } }),
    prepareImport: async () => ({ ok: true, value: { canceled: true } }),
    confirmImport: async () => ({ ok: false, error: { code: "UNKNOWN", message: "示例模式" } }),
    cancelImport: async () => ({ ok: true, value: undefined }),
    rebuildIndex: async () => ({ ok: true, value: { indexedCount: 12 } }),
    getSettings: async () => ({ ok: true, value: samplePets[0].memorySettings }),
    saveSettings: async ({ settings }) => ({ ok: true, value: settings }),
    getProviderStatus: async () => ({ ok: true, value: { state: "ready", message: "自动整理服务可用" } }),
    testProvider: async () => ({ ok: true, value: { state: "ready", message: "整理服务连接正常" } }),
    getStatus: async () => ({
      ok: true,
      value: {
        settings: samplePets[0].memorySettings,
        provider: { state: "ready", message: "自动整理服务可用" },
        indexState: "synced"
      }
    })
  },
  petWindow: {
    show: async () => ({ visible: true, clickThrough: false, activePetId: "pet-demo-1" }),
    close: async () => ({ visible: false, clickThrough: false }),
    getState: async () => ({ visible: true, clickThrough: false, activePetId: "pet-demo-1" }),
    previewSource: async () => ({ ok: true, previewId: 1 }),
    onStateChanged: () => () => {},
    onSourcePreviewFinished: () => () => {}
  }
};

contextBridge.exposeInMainWorld("desktopPet", api);
`;
}

function buildPetPreloadSource() {
  return `"use strict";
const { contextBridge } = require("electron");

const demoPet = {
  schemaVersion: 1,
  id: "pet-demo-1",
  name: "小灵灵",
  description: "示例桌宠",
  modelPath: "",
  avatar: "灵",
  personaPrompt: "你是小灵灵",
  uiSettings: { theme: "soft", clickThroughOpacity: 0.45, cursorFollowEnabled: true, desktopScale: 1 },
  capabilities: { chat: true, voiceInput: true, voiceOutput: true, subtitles: true },
  details: { role: "", personality: "", scenes: [], features: [] },
  screenAwarenessSettings: { enabled: true, mode: "quiet", persistentCaptureEnabled: false }
};

const api = {
  mood: {
    getDisplayState: async () => ({ value: 24, rangeId: "pleasant", label: "愉快" }),
    reportSystemEvent: async () => ({ changed: false, state: { value: 24, rangeId: "pleasant", label: "愉快" } }),
    saveMeterPosition: async () => {},
    onDisplayStateChanged: () => () => {},
    onRangeEntered: () => () => {}
  },
  petConfig: {
    onChanged: () => () => {}
  },
  aiChat: {
    stream: async () => ({ ok: false, message: "demo" }),
    cancel: async () => ({ ok: true }),
    onStreamEvent: () => () => {}
  },
  screenMonitor: {
    getAvailability: async () => ({
      petId: "pet-demo-1",
      visionEnabled: true,
      persistentCaptureEnabled: false,
      mode: "quiet",
      chatCapabilityState: "tested",
      independentCapabilityState: "untested",
      effectiveVisionCapabilityState: "tested",
      canUseVision: true
    }),
    listSources: async () => [
      { id: "screen:0:0", name: "整个屏幕", kind: "screen" },
      { id: "window:1:0", name: "代码编辑器", kind: "window" },
      { id: "window:2:0", name: "浏览器窗口", kind: "window" }
    ],
    start: async () => ({ ok: false, message: "demo" }),
    frame: async () => ({ ok: false, message: "demo" }),
    onReplyEvent: () => () => {},
    timing: () => {},
    reportReplyStatus: () => {},
    stop: async () => ({ ok: true, message: "已停止" }),
    getState: async () => ({ phase: "inactive", mode: "quiet", manualObservationActive: false })
  },
  textToSpeech: {
    speak: async () => ({ ok: false }),
    stop: async () => ({ ok: true })
  },
  presetVoice: {
    load: async () => ({ ok: false, message: "demo" })
  },
  speechStream: {
    start: async () => ({ ok: false, message: "demo" }),
    audio: () => {},
    stop: () => {},
    onResult: () => () => {}
  },
  petWindow: {
    close: async () => ({ visible: false, clickThrough: false }),
    toggleClickThrough: async () => ({ visible: true, clickThrough: false, activePetId: "pet-demo-1" }),
    setClickThroughControlInteractive: async () => ({ visible: true, clickThrough: false, activePetId: "pet-demo-1" }),
    setPointerInteractive: () => {},
    startDrag: async () => {},
    moveDrag: async () => {},
    endDrag: async () => {},
    setDesktopScale: async () => ({ ok: true, desktopScale: 1 }),
    getState: async () => ({ visible: true, clickThrough: false, activePetId: "pet-demo-1" }),
    consumePendingSourcePreview: async () => undefined,
    completeSourcePreview: async () => {},
    getPayload: async () => ({
      id: "pet-demo-1",
      name: "小灵灵",
      modelPath: "",
      avatar: "灵",
      definition: demoPet
    }),
    onStateChanged: () => () => {},
    onCursorMoved: () => () => {},
    onCloseEffect: () => () => {},
    onSourcePreview: () => () => {}
  }
};

contextBridge.exposeInMainWorld("desktopPet", api);
`;
}

function buildElectronMainScript() {
  return `"use strict";
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");

const baseUrl = process.env.HELP_SCREENSHOT_BASE_URL;
const outputDir = process.env.HELP_SCREENSHOT_OUTPUT_DIR;
const mainPreloadPath = process.env.HELP_SCREENSHOT_MAIN_PRELOAD;
const petPreloadPath = process.env.HELP_SCREENSHOT_PET_PRELOAD;

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForSelector(wc, selector, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = await wc.executeJavaScript(
      \`Boolean(document.querySelector(\${JSON.stringify(selector)}))\`
    );
    if (found) return;
    await wait(80);
  }
  throw new Error("Timed out waiting for selector: " + selector);
}

async function waitForNoSelector(wc, selector, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = await wc.executeJavaScript(
      \`Boolean(document.querySelector(\${JSON.stringify(selector)}))\`
    );
    if (!found) return;
    await wait(80);
  }
  throw new Error("Timed out waiting for selector removal: " + selector);
}

async function clickByText(wc, selector, textIncludes) {
  const ok = await wc.executeJavaScript(\`(() => {
    const nodes = Array.from(document.querySelectorAll(\${JSON.stringify(selector)}));
    const target = nodes.find((el) => (el.textContent || "").includes(\${JSON.stringify(textIncludes)}));
    if (!target) return false;
    target.click();
    return true;
  })()\`);
  if (!ok) throw new Error(\`Could not find \${selector} containing "\${textIncludes}"\`);
}

async function captureTo(win, fileName, rect) {
  await wait(240);
  const image = rect
    ? await win.webContents.capturePage(rect)
    : await win.webContents.capturePage();
  await fs.writeFile(path.join(outputDir, fileName), image.toPNG());
  console.log("Captured:", fileName);
}

async function getElementClip(wc, selector, pad = 20) {
  const rect = await wc.executeJavaScript(\`(() => {
    const el = document.querySelector(\${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  })()\`);
  if (!rect) throw new Error("Missing element for clip: " + selector);
  return {
    x: Math.max(0, Math.floor(rect.x - pad)),
    y: Math.max(0, Math.floor(rect.y - pad)),
    width: Math.ceil(rect.width + pad * 2),
    height: Math.ceil(rect.height + pad * 2)
  };
}

async function getElementsRangeClip(wc, selectors, pad = 16) {
  const rect = await wc.executeJavaScript(\`(() => {
    const rects = \${JSON.stringify(selectors)}
      .map((sel) => document.querySelector(sel))
      .filter(Boolean)
      .map((el) => el.getBoundingClientRect());
    if (!rects.length) return null;
    const left = Math.min(...rects.map((r) => r.left));
    const top = Math.min(...rects.map((r) => r.top));
    const right = Math.max(...rects.map((r) => r.right));
    const bottom = Math.max(...rects.map((r) => r.bottom));
    return { x: left, y: top, width: right - left, height: bottom - top };
  })()\`);
  if (!rect) throw new Error("Missing elements for clip: " + selectors.join(", "));
  return {
    x: Math.max(0, Math.floor(rect.x - pad)),
    y: Math.max(0, Math.floor(rect.y - pad)),
    width: Math.ceil(rect.width + pad * 2),
    height: Math.ceil(rect.height + pad * 2)
  };
}

async function run() {
  app.on("window-all-closed", (event) => event.preventDefault());
  await app.whenReady();

  // 1. Main Window captures (offscreen for crisp, non-intrusive rendering)
  const mainWin = new BrowserWindow({
    width: 1480,
    height: 1020,
    useContentSize: true,
    show: false,
    backgroundColor: "#f4f6fc",
    webPreferences: {
      preload: mainPreloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      offscreen: true
    }
  });

  await mainWin.loadURL(baseUrl + "/index.html");
  await waitForNoSelector(mainWin.webContents, ".startupSplash", 10000);
  await waitForSelector(mainWin.webContents, ".petCardButton", 8000);
  await wait(300);

  // Clean scrollbar polish & disable smooth scroll jumps during captures
  await mainWin.webContents.insertCSS("* { scroll-behavior: auto !important; }");

  // Select the first demo pet so home-overview shows the rich stage & details panel
  await clickByText(mainWin.webContents, ".petCardButton", "小灵灵");
  await waitForSelector(mainWin.webContents, ".stagePane .memoryStageAction", 8000);
  await wait(450);

  // 1) Home overview
  await captureTo(mainWin, "home-overview.png");

  // 2) Online Pet Store & Local Import & AI Import wizard
  await clickByText(mainWin.webContents, ".topbarImportButton", "获取桌宠");
  await waitForSelector(mainWin.webContents, ".petStoreGrid .petStoreCard", 6000);
  await wait(350);
  const storeClip = await getElementClip(mainWin.webContents, ".petPackageDialog", 20);
  await captureTo(mainWin, "pet-store-online.png", storeClip);

  await clickByText(mainWin.webContents, ".packageSourceTab", "本地导入");
  await waitForSelector(mainWin.webContents, ".packageLocalDropCard", 5000);
  await wait(250);
  const localClip = await getElementClip(mainWin.webContents, ".petPackageDialog", 20);
  await captureTo(mainWin, "import-pet-package-check.png", localClip);

  // Trigger beginImport to show AI reuse / manual AI step
  await clickByText(mainWin.webContents, ".packageLocalDropCard button", "选择 .zmling 文件");
  await waitForSelector(mainWin.webContents, ".packageStepAi", 6000);
  await wait(250);
  const importAiClip = await getElementClip(mainWin.webContents, ".petPackageDialog", 20);
  await captureTo(mainWin, "import-pet-ai-config.png", importAiClip);

  // Close import dialog
  await mainWin.webContents.executeJavaScript(\`document.querySelector('.petPackageDialog header button[aria-label="关闭获取桌宠窗口"]')?.click()\`);
  await waitForNoSelector(mainWin.webContents, ".petPackageDialog");
  await wait(200);

  // 3) App Update Dialog
  await mainWin.webContents.executeJavaScript(\`window.desktopPet.appUpdate.check()\`);
  await waitForSelector(mainWin.webContents, ".appUpdateDialog[open]", 6000);
  await mainWin.webContents.executeJavaScript(\`(() => {
    const details = document.querySelector(".appUpdateChangelog");
    if (details) details.open = true;
  })()\`);
  await wait(300);
  const updateClip = await getElementClip(mainWin.webContents, ".appUpdateDialog", 20);
  await captureTo(mainWin, "app-update-dialog.png", updateClip);
  await clickByText(mainWin.webContents, ".appUpdateActions button", "稍后");
  await wait(200);

  // 4) Memory Book
  await clickByText(mainWin.webContents, ".memoryStageAction", "记忆书");
  await waitForSelector(mainWin.webContents, ".memoryCoverScene", 6000);
  await waitForNoSelector(mainWin.webContents, ".memoryOnboardingOverlay", 6000);
  await wait(450);
  await captureTo(mainWin, "memory-book.png");
  await clickByText(mainWin.webContents, ".memoryBackButton", "返回详情");
  await waitForSelector(mainWin.webContents, ".stagePane", 6000);

  // 5) Create New Pet Form (Basic Info)
  await clickByText(mainWin.webContents, ".createPetHeroButton", "创建新桌宠");
  await waitForSelector(mainWin.webContents, ".basicInfoPanel", 6000);
  await mainWin.webContents.executeJavaScript(\`(() => {
    const input = document.querySelector(".avatarNameField input");
    if (input) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(input, "示例桌宠");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  })()\`);
  await wait(250);
  await captureTo(mainWin, "create-pet-form.png");

  // Return home and open Editor for configured pet-demo-1
  await mainWin.webContents.executeJavaScript(\`document.querySelector(".editorBackButton")?.click()\`);
  await waitForSelector(mainWin.webContents, ".unsavedDialog, .stagePane", 5000);
  await mainWin.webContents.executeJavaScript(\`(() => {
    const btns = Array.from(document.querySelectorAll(".unsavedDialog button"));
    const leave = btns.find((b) => b.textContent.includes("放弃") || b.textContent.includes("离开"));
    if (leave) leave.click();
  })()\`);
  await waitForSelector(mainWin.webContents, ".stagePane", 6000);
  await clickByText(mainWin.webContents, ".stagePrimaryActions button", "编辑");
  await waitForSelector(mainWin.webContents, ".editorShell", 6000);

  // 6) Live2D panel (close preview canvas so we show the clean imported summary card, or show import flow)
  await clickByText(mainWin.webContents, ".editorTabs .editorTab", "Live2D");
  await waitForSelector(mainWin.webContents, ".live2dEditorPanel", 6000);
  await wait(350);
  // Collapse the preview canvas (which has no real .moc3 in isolated demo mode) and show imported card cleanly
  await mainWin.webContents.executeJavaScript(\`(() => {
    const closeBtn = Array.from(document.querySelectorAll(".live2dPreviewActions button")).find((b) => b.textContent.includes("收起预览"));
    if (closeBtn) closeBtn.click();
  })()\`);
  await wait(250);
  await captureTo(mainWin, "live2d-import.png");

  // 7) Theme Style
  await clickByText(mainWin.webContents, ".editorSubTabs .editorSubTab", "主题风格");
  await waitForSelector(mainWin.webContents, ".themeStyleGrid, .themeCards, .themeGallery, .editorPanel", 6000);
  await wait(350);
  await captureTo(mainWin, "theme-style.png");

  // 8) Quick Actions
  await clickByText(mainWin.webContents, ".editorSubTabs .editorSubTab", "快捷操作");
  await waitForSelector(mainWin.webContents, ".quickActionsEditorPanel", 6000);
  await wait(300);
  await captureTo(mainWin, "quick-actions.png");

  // 9) AI Service (full page & lower capability section)
  await clickByText(mainWin.webContents, ".editorSubTabs .editorSubTab", "AI 服务");
  await waitForSelector(mainWin.webContents, ".llmConfigPanel", 6000);
  await wait(350);
  await mainWin.webContents.executeJavaScript(\`document.querySelector(".editorContent")?.scrollTo(0, 0)\`);
  await wait(200);
  await captureTo(mainWin, "ai-connection.png");
  const aiCapClip = await getElementsRangeClip(
    mainWin.webContents,
    [".llmConfigFlow > section:nth-child(2)", ".llmConfigFlow > section:nth-child(3)", ".llmSettingsActions"],
    18
  );
  await captureTo(mainWin, "ai-capabilities.png", aiCapClip);

  // 10) Vision Check
  await clickByText(mainWin.webContents, ".editorSubTabs .editorSubTab", "视觉功能");
  await waitForSelector(mainWin.webContents, ".visionPanel", 6000);
  await wait(350);
  await captureTo(mainWin, "vision-check.png");

  // 11) Persona
  await clickByText(mainWin.webContents, ".editorSubTabs .editorSubTab", "角色人设");
  await waitForSelector(mainWin.webContents, ".personaEditorPanel", 6000);
  await wait(300);
  await captureTo(mainWin, "persona-editor.png");

  // 12) Events
  await clickByText(mainWin.webContents, ".editorSubTabs .editorSubTab", "事件配置");
  await waitForSelector(mainWin.webContents, ".eventSettingsPanel", 6000);
  await wait(300);
  await captureTo(mainWin, "events-editor.png");

  // 13) Expressions & Motions
  await clickByText(mainWin.webContents, ".editorSubTabs .editorSubTab", "表情与动作");
  await waitForSelector(mainWin.webContents, ".expressionMappingPanel", 6000);
  await wait(350);
  await captureTo(mainWin, "expression-mapping.png");

  // 14) Voice Input (full & options card)
  await clickByText(mainWin.webContents, ".editorSubTabs .editorSubTab", "语音输入");
  await waitForSelector(mainWin.webContents, ".voiceInputPanel", 6000);
  await wait(300);
  await mainWin.webContents.executeJavaScript(\`document.querySelector(".editorContent")?.scrollTo(0, 0)\`);
  await wait(200);
  await captureTo(mainWin, "voice-input-connection.png");
  const voiceOptClip = await getElementsRangeClip(
    mainWin.webContents,
    [".voiceInputParams", ".voiceInputPanel .panelSaveActions"],
    16
  );
  await captureTo(mainWin, "voice-input-options.png", voiceOptClip);

  // 15) Voice Model (top & clean output section)
  await clickByText(mainWin.webContents, ".editorSubTabs .editorSubTab", "声音模型");
  await waitForSelector(mainWin.webContents, ".voiceEditorPanel", 6000);
  await wait(450);
  await mainWin.webContents.executeJavaScript(\`document.querySelector(".editorContent")?.scrollTo(0, 0)\`);
  await wait(200);
  await captureTo(mainWin, "voice-model-resources.png");
  await mainWin.webContents.executeJavaScript(\`(() => {
    const el = document.querySelector(".editorContent");
    if (el) el.scrollTop = el.scrollHeight;
  })()\`);
  await wait(250);
  const voiceOutClip = await getElementsRangeClip(
    mainWin.webContents,
    [".voiceRefTextField", ".voiceEditorPanel section[aria-label='语音回复设置']", ".voiceEditorPanel .panelSaveActions"],
    18
  );
  await captureTo(mainWin, "voice-model-output.png", voiceOutClip);

  // 16) Preset Voice
  await clickByText(mainWin.webContents, ".editorSubTabs .editorSubTab", "预设台词语音");
  await waitForSelector(mainWin.webContents, ".presetVoicePanel", 6000);
  await wait(350);
  await captureTo(mainWin, "preset-voice.png");

  // 17) Mood (select the configured "happy" range so all controls are populated)
  await clickByText(mainWin.webContents, ".editorTabs .editorTab", "心情配置");
  await waitForSelector(mainWin.webContents, ".moodPanel", 6000);
  await wait(300);
  await clickByText(mainWin.webContents, ".moodScaleOption", "愉快");
  await wait(250);
  await captureTo(mainWin, "mood-editor.png");

  mainWin.destroy();

  // 2. Pet Window captures (radial menu & screen monitor popover)
  const petWin = new BrowserWindow({
    width: 570,
    height: 720,
    useContentSize: true,
    show: false,
    backgroundColor: "#eef2f8",
    webPreferences: {
      preload: petPreloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      offscreen: true
    }
  });

  await petWin.loadURL(baseUrl + "/pet.html?petId=pet-demo-1&petName=%E5%B0%8F%E7%81%B5%E7%81%B5&avatar=%E7%81%B5");
  await waitForSelector(petWin.webContents, ".petDragSurface", 6000);
  await petWin.webContents.insertCSS(\`
    html, body, #pet-root, .petWindowShell {
      background:
        radial-gradient(circle at 20% 20%, rgba(167, 155, 255, 0.16), transparent 46%),
        radial-gradient(circle at 80% 80%, rgba(103, 213, 188, 0.14), transparent 50%),
        linear-gradient(145deg, #f5f7fc 0%, #eaf0f8 100%) !important;
    }
    .live2dError {
      display: none !important;
    }
    .live2dHost::after {
      content: "";
      position: absolute;
      inset: 14% 18% 6% 18%;
      border-radius: 999px;
      background: radial-gradient(circle at 50% 42%, rgba(255,255,255,0.92), rgba(232,228,255,0.72) 64%, rgba(208,243,234,0.45));
      border: 2px solid rgba(103, 87, 232, 0.18);
      box-shadow: 0 24px 50px rgba(84, 78, 156, 0.12);
      pointer-events: none;
    }
  \`);
  await petWin.webContents.executeJavaScript(\`(() => {
    const host = document.querySelector(".live2dHost");
    if (!host || host.querySelector(".demoMascotOverlay")) return;
    const img = document.createElement("img");
    img.className = "demoMascotOverlay";
    img.alt = "";
    img.style.cssText = "position:absolute;inset:8% 10% 4% 10%;width:80%;height:88%;object-fit:contain;pointer-events:none;z-index:1;";
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 460"><defs><linearGradient id="c" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#8b7dff"/><stop offset="100%" stop-color="#5cc8af"/></linearGradient></defs><ellipse cx="180" cy="404" rx="76" ry="14" fill="#6b5ce7" opacity="0.14"/><path d="M116 376 C122 298 144 268 180 268 C216 268 238 298 244 376 Z" fill="url(#c)" opacity="0.92"/><circle cx="180" cy="80" r="9" fill="#6b5ce7"/><rect x="176" y="86" width="8" height="22" rx="4" fill="#6b5ce7"/><rect x="96" y="106" width="168" height="142" rx="68" fill="#fff" stroke="#6b5ce7" stroke-width="6"/><circle cx="146" cy="176" r="11" fill="#4f3fc5"/><circle cx="214" cy="176" r="11" fill="#4f3fc5"/><ellipse cx="126" cy="198" rx="12" ry="7" fill="#ffb3c8" opacity="0.72"/><ellipse cx="234" cy="198" rx="12" ry="7" fill="#ffb3c8" opacity="0.72"/><path d="M164 202 Q180 216 196 202" fill="none" stroke="#4f3fc5" stroke-width="6" stroke-linecap="round"/></svg>');
    host.appendChild(img);
  })()\`);
  await wait(300);

  // Trigger context menu at center of pet stage
  await petWin.webContents.executeJavaScript(\`(() => {
    const stage = document.querySelector(".petDragSurface");
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    stage.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width * 0.52,
      clientY: rect.top + rect.height * 0.44
    }));
  })()\`);
  await waitForSelector(petWin.webContents, ".petRadialMenu", 5000);
  await wait(500);
  await captureTo(petWin, "pet-radial-menu.png", { x: 25, y: 100, width: 450, height: 430 });

  // Open Screen Monitor Popover by clicking Vision button in radial menu
  await clickByText(petWin.webContents, ".petRadialButton", "视觉");
  await waitForSelector(petWin.webContents, ".screenMonitorPopover", 5000);
  await wait(400);
  const monitorClip = await getElementClip(petWin.webContents, ".screenMonitorPopover", 16);
  await captureTo(petWin, "vision-monitor-menu.png", monitorClip);

  petWin.destroy();
  app.exit(0);
}

run().catch((err) => {
  console.error(err);
  app.exit(1);
});
`;
}

async function main() {
  const { server, baseUrl } = await startStaticServer(rendererRoot);
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "zml-help-shot-"));
  const userDataDir = path.join(tempDir, "userData");
  const mainPreloadPath = path.join(tempDir, "preload-main.cjs");
  const petPreloadPath = path.join(tempDir, "preload-pet.cjs");
  const electronMainPath = path.join(tempDir, "electron-main.cjs");

  await fs.mkdir(userDataDir, { recursive: true });
  await fs.mkdir(outputDir, { recursive: true });
  await fs.writeFile(mainPreloadPath, buildMainPreloadSource(), "utf8");
  await fs.writeFile(petPreloadPath, buildPetPreloadSource(), "utf8");
  await fs.writeFile(electronMainPath, buildElectronMainScript(), "utf8");

  try {
    await new Promise((resolve, reject) => {
      const child = spawn(
        electronPath,
        [electronMainPath, `--user-data-dir=${userDataDir}`],
        {
          stdio: "inherit",
          env: {
            ...process.env,
            HELP_SCREENSHOT_BASE_URL: baseUrl,
            HELP_SCREENSHOT_OUTPUT_DIR: outputDir,
            HELP_SCREENSHOT_MAIN_PRELOAD: mainPreloadPath,
            HELP_SCREENSHOT_PET_PRELOAD: petPreloadPath
          }
        }
      );
      child.on("error", reject);
      child.on("exit", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`Electron exited with code ${code}`));
      });
    });
  } finally {
    server.close();
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
