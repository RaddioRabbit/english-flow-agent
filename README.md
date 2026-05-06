# English Flow Agent · 英语句子解析生成器

> 面向英语学习内容创作者的 AI 内容生成平台。
> 输入任意英语句子，自动生成结构化的图文音视频学习材料。
> 句子讲解链路使用 **LangGraph 状态机** 编排「输入校验 → 讲解生成 → 人工审核」三段，下游图片 / TTS / 视频 / 小红书阶段由独立的 Vite 插件按需调用。

<p>
  <img alt="React" src="https://img.shields.io/badge/React-18.3-61DAFB?logo=react&logoColor=white">
  <img alt="Vite" src="https://img.shields.io/badge/Vite-5.4-646CFF?logo=vite&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white">
  <img alt="LangGraph" src="https://img.shields.io/badge/LangGraph-1.2.9-1C3C3C">
  <img alt="Tailwind" src="https://img.shields.io/badge/Tailwind-3.4-06B6D4?logo=tailwindcss&logoColor=white">
  <img alt="License" src="https://img.shields.io/badge/license-MIT-green">
</p>

---

## 目录

- [项目简介](#项目简介)
- [核心架构：LangGraph 子工作流](#核心架构langgraph-子工作流)
- [功能特性](#功能特性)
- [技术栈](#技术栈)
- [项目结构](#项目结构)
- [快速开始](#快速开始)
- [环境变量](#环境变量)
- [开发指南](#开发指南)
- [API 路由概览](#api-路由概览)
- [核心使用流程](#核心使用流程)
- [故障排查 / FAQ](#故障排查--faq)
- [许可证](#许可证)

---

## 项目简介

English Flow Agent 把「输入一句英语原文 → 输出一整套教学材料」拆分成多个独立服务：

- **句子讲解** 走 LangGraph StateGraph，把「校验 → 讲解生成 → 人工审核」三段建模为状态机，可中断、可恢复、可单节点重试
- **图片 / TTS / 视频 / 小红书文案** 由各自的 Vite 插件 + 服务函数独立编排，互不阻塞

价值主张：**让句子讲解的人工审核环节具备显式状态快照与中断恢复能力，而不是把整条 AI 长链路塞进一个黑盒回调**。

---

## 核心架构：LangGraph 子工作流

句子讲解链路以 **LangGraph（`@langchain/langgraph`）** 作为编排引擎，使用 `StateGraph` + `Annotation.Root` 建模一个三段子工作流。下游图片 / TTS / 视频 / 小红书阶段由对应业务插件单独驱动，并不在该 StateGraph 中执行。

### 工作流状态定义

使用 LangGraph 的 `Annotation.Root` 定义强类型工作流状态 `WorkflowState`（见 `server/langgraph/sentence-explanation-workflow.ts`）：

```text
workflowId / threadId   → 工作流唯一标识
stage                   → 当前阶段（input → explanation → human_review → finalized/failed）
input                   → 用户输入（句子、书名、作者、配置选项）
nodes[]                 → 节点执行状态快照
humanReview             → 人工审核状态（required / approved / editedPayload）
explanation             → AI 生成的句子讲解内容
errors[]                → 可恢复错误日志
checkpoints[]           → 中断/恢复检查点记录
metadata                → 起止时间、模型提供方等元数据
```

> 状态结构同时保留了 `images / tts / video / xiaohongshu` 字段以便后续接入，但当前 `/start` 入口在 `buildWorkflowInput` 中将这四个 `generate*` 选项全部置为 `false`，对应节点会被 `markSkipped` 跳过。也就是说，**当前真正在 StateGraph 中执行的只有 `validate_input → sentence_explanation → human_review`**。

### 工作流节点编排

```text
        ┌──────────────────────┐
        │  validate_input      │  输入校验
        └──────────┬───────────┘
                   ▼
        ┌──────────────────────┐
        │ sentence_explanation │  调用 LLM 生成结构化讲解
        └──────────┬───────────┘
                   ▼
        ┌──────────────────────┐
        │   human_review       │  ⏸ Human-in-the-loop 中断点
        └──────────┬───────────┘
                   ▼ (审核通过)
                  END
```

每个节点统一遵循 **`running` → `done` / `skipped` / `waiting` / `error`** 的状态生命周期。

### Human-in-the-Loop 人工审核

工作流在 `human_review` 节点主动中断，等待用户确认或编辑：

- **中断**：生成讲解后进入 `waiting` 状态，前端展示内容供用户审核
- **恢复**：用户点击「确认」或提交编辑内容，调用 `/resume` 接口恢复工作流
- **编辑透传**：用户的修改通过 `editedPayload` 传递至下游节点，确保人工校正生效

### 错误处理与单节点重试

- **节点级容错**：每个节点包裹 try-catch，失败时记录 `recoverable: true` 的错误快照，工作流进入 `failed` 阶段但保留完整上下文
- **单节点重试**：通过 `/retry` 接口指定 `nodeId`，可从失败节点重新执行，无需重启整个工作流
- **检查点机制**：每次进入 `waiting` 状态时自动写入 `checkpoints` 数组，记录节点名、threadId 与时间点

---

## 功能特性

### 五大核心学习模块

每个句子可生成 5 种可视化学习卡片（条漫风格）：

| 模块 | 内容 | 面板数 |
|------|------|--------|
| **句译对照图** | 句子翻译与中英文对照 | 6 格 |
| **句式分析图** | 语法结构深度解析 | 4 格 |
| **句式总结图** | 句子结构归纳总结 | 2 格 |
| **词汇解析图** | 重点词汇卡片 | 6 格 |
| **雅思备考图** | IELTS 考试相关提示 | 4 格 |

### 句子讲解系统（LangGraph 子工作流）

- **文章模式**：生成完整的句子讲解文章，带分段 TTS 语音朗读
- **视频模式**：将讲解内容与语音合成为 MP4 视频，支持字幕导出
- **工作流特性**：状态机化的「校验 → 讲解 → 人工审核」三段式编排、人工审核中断/恢复、单节点重试、检查点记录

### 小红书分析

为英语原著句子生成小红书风格的中文深度解析内容，包含 5 个备选标题和完整正文。

### 文字风格迁移

将参考图片上的文字风格迁移到目标图片，支持自定义修改文字内容。

### 其他

- 任务历史管理与本地持久化（localStorage + IndexedDB）
- Supabase 云端任务/图片快照（任务跨设备同步）
- 图片批量下载、视频导出
- 上传参考图指导 AI 生成风格
- 响应式设计，适配桌面与移动端

---

## 技术栈

> 表中所列均为代码中**实际 import 并在运行链路上启用**的依赖。

| 分类 | 选型 |
|------|------|
| **工作流引擎** | LangGraph (`@langchain/langgraph` 1.2.9) — 用于句子讲解的「校验 → 讲解 → 人工审核」子工作流 |
| **前端框架** | React 18.3 · Vite 5.4 · TypeScript 5.8 |
| **UI 组件** | shadcn/ui · Radix UI（30+ 原生组件）· `lucide-react` 图标 |
| **样式** | Tailwind CSS 3.4 · 自定义金墨主题 · `tailwindcss-animate` |
| **状态管理** | TanStack Query 5（服务端态） · localStorage / IndexedDB（本地态） |
| **路由** | React Router DOM 6 |
| **表单** | React Hook Form |
| **AI 接入** | OpenAI Chat Completions 兼容协议（默认指向阿里云 dashscope 的 Qwen，也兼容 OpenAI / Kimi 等）通过原生 `fetch` 调用，未引入第三方 SDK |
| **图片生成** | Google Gemini Image（`gemini-3.1-flash-image-preview） |
| **TTS** | MiniMax `t2a_v2` |
| **媒体处理** | `ffmpeg-static`（视频合成）· Framer Motion（动效） |
| **云端存储** | Supabase JS 2.99（任务快照 / 图片快照） |
| **测试** | Vitest 3 · Testing Library · jsdom |

---

## 项目结构

```
.
├── api/                                # Serverless 函数（生产部署用）
│   ├── image-generation/
│   │   ├── batch.ts                    # 批量图片生成
│   │   └── generate.ts                 # 单张图片生成
│   ├── sentence-explanation.ts         # 句子讲解（300s）
│   ├── sentence-explanation-tts.ts     # TTS 合成（300s）
│   ├── sentence-explanation-tts-preview.ts
│   ├── sentence-explanation-video.ts   # 视频合成（300s）
│   ├── sentence-explanation-video-fonts.ts
│   └── text-analysis.ts                # 文本解析（60s）
│
├── server/                             # 业务后端（Vite 插件 + 服务）
│   ├── langgraph/                      # ⭐ LangGraph 工作流核心
│   │   ├── sentence-explanation-workflow.ts        # StateGraph 定义
│   │   └── sentence-explanation-workflow-plugin.ts # Vite 插件（暴露 API 路由）
│   ├── agents/                         # 图片生成子 Agent（按面板拆分）
│   ├── sentence-explanation-{plugin,service}.ts
│   ├── sentence-explanation-tts-{plugin,service}.ts
│   ├── sentence-explanation-video-{plugin,service}.ts
│   ├── image-generation-{plugin,service,skill}.ts
│   ├── text-analysis-{plugin,service,service-v2}.ts
│   ├── text-transfer-{plugin,skill-shim}.ts
│   ├── xiaohongshu-analysis-{plugin,service}.ts
│   ├── aifast-image-{api,skill-shim}.ts
│   ├── english-sentence-explanation-skill-*.ts
│   ├── translation-image-highlights-skill-shim.ts
│   ├── runtime-skill-registry.ts
│   └── python-runner.ts
│
├── src/
│   ├── pages/                          # 11 个路由页面
│   │   ├── HomePage.tsx
│   │   ├── CreateTask.tsx              # 创建任务（默认入口）
│   │   ├── EditTaskPage.tsx
│   │   ├── TaskExecution.tsx           # 任务执行与进度
│   │   ├── TaskResults.tsx
│   │   ├── SentenceExplanationPage.tsx
│   │   ├── SentenceExplanationVideoPage.tsx
│   │   ├── TextTransferPage.tsx
│   │   ├── HistoryPage.tsx
│   │   ├── AboutPage.tsx
│   │   └── NotFound.tsx
│   ├── components/ui/                  # shadcn/ui 组件库
│   ├── lib/                            # 业务工具与契约
│   │   ├── langgraph-workflow-contract.ts          # 前后端共享工作流类型
│   │   ├── langgraph-sentence-explanation-client.ts
│   │   ├── sentence-explanation-{client,contract}.ts
│   │   ├── supabase-{client,task-snapshots,image-store}.ts
│   │   └── ...
│   ├── App.tsx · main.tsx
│   └── index.css
│
├── public/                             # 静态资源
├── font/                               # 视频合成字体
├── .claude/                            # Claude Code Agent / Skill 配置
├── vite.config.ts                      # Vite + 服务端 plugin 装配
├── tailwind.config.ts · postcss.config.js
├── eslint.config.js · tsconfig*.json
└── package.json
```

---

## 快速开始

### 环境要求

- **Node.js** ≥ 18
- **npm** 或 **bun**（推荐 bun，仓库内已含 `bun.lock`）
- 一个 OpenAI 兼容协议的 LLM API Key（默认推荐阿里云 dashscope 的 Qwen，也可以是 OpenAI / Kimi 等）

### 安装与运行

```bash
# 1. 克隆仓库
git clone <YOUR_GIT_URL>
cd english-flow-agent

# 2. 安装依赖
npm install            # 或 bun install

# 3. 配置环境变量
cp .env.example .env.local
# 编辑 .env.local，至少填入一组可用的 LLM 凭据

# 4. 启动开发服务器（默认端口 8082）
npm run dev
```

打开浏览器访问 [http://localhost:8082](http://localhost:8082) 即可。

### 构建与预览

```bash
npm run build          # 生产构建
npm run build:dev      # 开发模式构建（保留 sourcemap）
npm run preview        # 本地预览生产产物
```

### npm scripts 一览

| 命令 | 说明 |
|------|------|
| `npm run dev` | 启动 Vite 开发服务器（自动加载所有 server plugin） |
| `npm run build` | 生产构建到 `dist/` |
| `npm run build:dev` | 开发模式构建（debug 用） |
| `npm run preview` | 预览生产构建 |
| `npm run lint` | ESLint 代码检查 |
| `npm run test` | Vitest 单测（一次性） |
| `npm run test:watch` | Vitest watch 模式 |

---

## 环境变量

在项目根目录创建 `.env.local`，按需填入。**至少配置一组 LLM 凭据**即可启动。

```bash
# === LLM（OpenAI 兼容协议）===
# 默认推荐阿里云 dashscope（Qwen 模型），也可以填 OpenAI / Kimi 等任何兼容服务
LLM_BASE_URL=
LLM_API_KEY=
LLM_MODEL=
ENABLE_TOOL_SEARCH=

# === 图片生成（Gemini）===
GEMINI_API_KEY=
AIFAST_API_KEY=
AIFAST_BASE_URL=

# === TTS（MiniMax）===
MINIMAX_API_KEY=
MINIMAX_BASE_URL=
SENTENCE_EXPLANATION_TTS_CONCURRENCY=1   # 降低并发以避免触发速率限制

# === Supabase（任务/图片云端快照）===
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
```

> 仅有 `LLM_*` 必填；其它服务（Gemini / MiniMax / Supabase）按用到的功能模块按需配置即可。

---

## 开发指南

### 测试

```bash
npm run test           # 运行全部 Vitest 单测
npm run test:watch     # 实时监听
```

### Lint & 类型检查

```bash
npm run lint           # ESLint flat config（eslint.config.js）
npx tsc --noEmit       # 全量 TypeScript 类型检查
```

### 调试 LangGraph 工作流

- 工作流状态：浏览器 Network 面板查看 `/api/sentence-explanation/status/:id` 轮询响应
- 中断点：在 `human_review` 节点会主动 `waiting`，前端弹出审核面板
- 恢复 / 重试：调用 `/resume` 或 `/retry?nodeId=xxx`

---

## API 路由概览

所有路由以 Serverless 函数形式提供，开发态由 Vite 插件挂载，生产态由 `api/` 目录下的处理器派发。

| 路由 | 方法 | 超时 | 说明 |
|------|------|------|------|
| `/api/text-analysis` | POST | 60s | 句子文本解析 |
| `/api/sentence-explanation` | POST | 300s | 句子讲解（含 LangGraph 工作流入口） |
| `/api/sentence-explanation-tts` | POST | 300s | 段落 TTS 合成 |
| `/api/sentence-explanation-tts-preview` | POST | 60s | TTS 预览（短文本） |
| `/api/sentence-explanation-video` | POST | 300s | 视频合成（含字体打包） |
| `/api/sentence-explanation-video-fonts` | GET | 60s | 字体清单 |
| `/api/image-generation/generate` | POST | 默认 | 单张图片生成 |
| `/api/image-generation/batch` | POST | 默认 | 批量图片生成 |

> 工作流相关子路由（`/start`, `/status/:id`, `/resume`, `/retry`）由 `server/langgraph/sentence-explanation-workflow-plugin.ts` 在开发态挂载，并在生产态由 `api/sentence-explanation.ts` 派发。

---

## 核心使用流程

1. **创建任务**：在首页输入英语句子、书名、作者
2. **启动 LangGraph 工作流**：后端初始化 `StateGraph`，进入 `validate_input` 节点
3. **生成讲解**：`sentence_explanation` 节点调用 LLM 生成结构化讲解
4. **人工审核中断**：`human_review` 节点将工作流转为 `waiting` 状态，前端展示内容
5. **用户确认恢复**：审核通过后调用 `/resume` 恢复工作流
6. **下游内容生成**：按需触发图片、TTS、视频、小红书文案
7. **查看结果**：在结果页浏览、下载所有生成内容

---

## 故障排查 / FAQ

<details>
<summary><b>Q1：启动后调用 LLM API 返回 401 / 403？</b></summary>

请检查 `.env.local` 中的 `LLM_API_KEY` 是否填写，以及该 key 在对应平台是否仍然有效、未超额。生产部署需在对应平台配置环境变量并重新部署。

</details>

<details>
<summary><b>Q2：视频合成失败 / FFmpeg 报错？</b></summary>

- 本地：项目使用 `ffmpeg-static`，无需系统级 FFmpeg。如失败请删除 `node_modules` 后重装。
- 线上：Serverless 函数已设置 `maxDuration: 300`，仍超时多半是素材过大；考虑拆分段落或降低分辨率。

</details>

<details>
<summary><b>Q3：工作流卡在 `waiting` 状态？</b></summary>

这是正常的 Human-in-the-Loop 中断点。打开任务详情页点击「审核通过」，前端会调用 `/resume` 恢复工作流。

</details>

<details>
<summary><b>Q4：单节点失败如何重试？</b></summary>

任务执行页对应节点会展示「重试」按钮，触发 `/retry?nodeId=xxx`。也可手动 POST 该接口指定 `nodeId`。

</details>

<details>
<summary><b>Q5：是否必须配置 Supabase？</b></summary>

不必。默认仅使用 localStorage / IndexedDB；只有需要跨设备同步任务和图片快照时才填入 `NEXT_PUBLIC_SUPABASE_URL` 等变量。

</details>

<details>
<summary><b>Q6：开发端口被占用？</b></summary>

修改 `vite.config.ts` 中的 `server.port`，或运行 `npm run dev -- --port 5173`。

</details>

---

## 许可证

本项目基于 [MIT License](./LICENSE) 开源。

```
Copyright (c) 2026 English Flow Agent contributors
```
