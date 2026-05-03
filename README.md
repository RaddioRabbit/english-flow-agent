# English Flow Agent / 英语句子解析生成器

> 基于 **LangGraph 状态机工作流**驱动的 AI 英语教育内容生成平台。输入任意英语句子，即可通过可编排、可中断、可恢复的多阶段工作流，自动生成结构化的学习材料（句译对照、语法分析、词汇卡片、雅思提示）及配套的图文音视频内容。

---

## 核心架构：LangGraph 工作流驱动

本项目以 **LangGraph（`@langchain/langgraph`）**作为核心编排引擎，将复杂的 AI 内容生成流程建模为状态机工作流，实现了多阶段任务的可靠执行、人工审核介入与错误恢复。

### 工作流状态定义

使用 LangGraph 的 `Annotation.Root` 定义强类型工作流状态 `WorkflowState`：

```
workflowId / threadId   → 工作流唯一标识
stage                   → 当前阶段（input → explanation → human_review → ...）
input                   → 用户输入（句子、书名、作者、配置选项）
nodes[]                 → 8 个节点的执行状态快照
humanReview             → 人工审核状态（required / approved / editedPayload）
explanation             → AI 生成的句子讲解内容
images / tts / video / xiaohongshu  → 各阶段产出物
errors[]                → 可恢复错误日志
checkpoints[]           → 中断/恢复检查点记录
metadata                → 起止时间、模型提供方等元数据
```

### 8 节点状态机编排

```
输入验证(validate_input)
    ↓
生成讲解(sentence_explanation) ──→ 调用 Claude API 生成结构化讲解
    ↓
人工审核(human_review) ────────→ Human-in-the-loop 中断点
    ↓（审核通过）
图片生成(image_generation)
    ↓
TTS 语音(tts)
    ↓
视频合成(video)
    ↓
小红书文案(xiaohongshu)
    ↓
完成(finalize)
```

每个节点统一遵循 **运行中(running) → 完成(done) / 跳过(skipped) / 等待(waiting) / 错误(error)** 的状态生命周期。

### Human-in-the-Loop 人工审核

工作流在 `human_review` 节点主动中断，等待用户确认或编辑：

- **中断**：生成讲解后进入 `waiting` 状态，前端展示内容供用户审核
- **恢复**：用户点击「确认」或提交编辑内容，调用 `/resume` 接口恢复工作流
- **编辑透传**：用户的修改通过 `editedPayload` 传递至下游节点，确保人工校正生效

### 错误处理与单节点重试

- **节点级容错**：每个节点包裹 try-catch，失败时记录 `recoverable: true` 的错误快照，工作流进入 `failed` 阶段但保留完整上下文
- **单节点重试**：通过 `/retry` 接口指定 `nodeId`，可从失败节点重新执行，无需重启整个工作流
- **阶段隔离**：失败节点的状态不会影响已完成的兄弟节点，支持精准修复

### 检查点机制

每次进入 `waiting` 状态时，自动写入 `checkpoints` 数组，记录节点名、threadId 与时间点，为后续审计、调试和断点续传提供可追溯依据。

---

## 技术亮点

| 亮点 | 实现 |
|------|------|
| **LangGraph 状态机建模** | 使用 `StateGraph` + `Annotation` 将长链路 AI 流程转化为可观测、可调试的状态机 |
| **Human-in-the-Loop** | 工作流原生支持中断-恢复模式，而非简单的异步回调 |
| **单节点重试** | 精确到节点的失败恢复机制，避免全链路重来 |
| **前后端状态同步** | 前端通过轮询 `/status/:id` 获取实时工作流快照，实现进度可视化 |
| **依赖注入** | 工作流节点通过 `WorkflowDependencies` 注入，便于测试时 Mock |
| **类型安全** | 全链路 TypeScript 类型覆盖，前后端共享 `langgraph-workflow-contract.ts` |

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

### 句子讲解系统（LangGraph 工作流驱动）

- **文章模式**：生成完整的句子讲解文章，带分段 TTS 语音朗读
- **视频模式**：将讲解内容与语音合成为 MP4 视频，支持字幕导出
- **工作流特性**：8 节点状态机编排、人工审核中断/恢复、单节点重试、检查点记录

### 小红书分析

为英语原著句子生成小红书风格的中文深度解析内容，包含 5 个备选标题和完整正文。

### 文字风格迁移

将参考图片上的文字风格迁移到目标图片，支持自定义修改文字内容。

### 其他功能

- 任务历史管理与本地持久化（localStorage + IndexedDB）
- 图片批量下载
- 支持上传参考图指导 AI 生成风格
- 响应式设计，适配桌面与移动端

---

## 技术栈

- **工作流引擎**：LangGraph（`@langchain/langgraph`）— 核心状态机编排
- **框架**：React 18 + Vite 5 + TypeScript
- **UI 组件**：shadcn/ui + Radix UI 原生组件
- **样式**：Tailwind CSS + 自定义金墨主题
- **状态管理**：TanStack Query（服务端状态）+ localStorage（本地持久化）
- **路由**：React Router DOM
- **AI 接入**：Claude API / OpenAI API / Kimi API
- **测试**：Vitest + React Testing Library + Playwright

---

## 项目结构

```
├── src/
│   ├── pages/                    # 页面组件（路由级别）
│   │   ├── CreateTask.tsx        # 创建任务 / 首页
│   │   ├── EditTaskPage.tsx      # 编辑解析内容
│   │   ├── TaskExecution.tsx     # 任务执行与进度
│   │   ├── TaskResults.tsx       # 查看生成结果
│   │   ├── SentenceExplanationPage.tsx    # 句子讲解文章
│   │   ├── SentenceExplanationVideoPage.tsx  # 讲解视频
│   │   ├── TextTransferPage.tsx  # 文字风格迁移
│   │   ├── HistoryPage.tsx       # 历史记录
│   │   └── AboutPage.tsx         # 关于页面
│   ├── components/ui/            # shadcn/ui 组件库（50+ 组件）
│   ├── lib/
│   │   ├── langgraph-workflow-contract.ts       # 前后端共享工作流类型
│   │   ├── langgraph-sentence-explanation-client.ts  # 前端工作流客户端
│   │   └── ...                   # 核心工具与业务逻辑
│   ├── test/                     # 测试文件
│   └── App.tsx                   # 应用入口
├── server/
│   ├── langgraph/                # LangGraph 工作流定义 ⭐
│   │   ├── sentence-explanation-workflow.ts       # StateGraph 状态机定义
│   │   └── sentence-explanation-workflow-plugin.ts # Vite 插件（API 路由）
│   ├── agents/                   # 图片生成子 Agent（按模块）
│   └── *.ts                      # 各功能插件
├── public/                       # 静态资源
├── .claude/
│   ├── agents/                   # Claude Code Agent 配置
│   └── skills/                   # AI 技能实现
└── docs/                         # 文档
```

---

## 快速开始

### 环境要求

- Node.js 18+
- npm 或 bun

### 安装与运行

```bash
# 克隆仓库
git clone <YOUR_GIT_URL>
cd english-flow-agent

# 安装依赖
npm i

# 启动开发服务器（默认端口 8082）
npm run dev
```

### 构建

```bash
# 生产构建
npm run build

# 开发模式构建
npm run build:dev

# 预览生产构建
npm run preview
```

---

## 环境变量

创建 `.env.local` 文件配置以下变量（按需）：

```bash
# Anthropic / Claude（文本分析 & LangGraph 工作流 LLM 调用）
ANTHROPIC_API_KEY=your_key
ANTHROPIC_BASE_URL=https://api.anthropic.com
ANTHROPIC_MODEL=claude-sonnet-4-6

# OpenAI / Kimi（小红书分析等）
OPENAI_API_KEY=your_key
Kimi_API_KEY=your_key

# Supabase（可选，用于云端图片存储）
VITE_SUPABASE_URL=your_url
VITE_SUPABASE_ANON_KEY=your_key
```

---

## 开发

```bash
# 运行测试
npm run test

# 测试 watch 模式
npm run test:watch

# 代码检查
npm run lint
```

---

## 核心流程

1. **创建任务**：在首页输入英语句子、书名、作者
2. **启动 LangGraph 工作流**：后端初始化 `StateGraph`，进入 `validate_input` 节点
3. **生成讲解**：`sentence_explanation` 节点调用 Claude API 生成结构化讲解
4. **人工审核中断**：`human_review` 节点将工作流转为 `waiting` 状态，前端展示内容
5. **用户确认恢复**：用户审核通过后，调用 `/resume` 恢复工作流
6. **并行/串行生成**：依次或按需执行图片生成、TTS、视频、小红书文案节点
7. **查看结果**：在结果页浏览、下载所有生成的内容

---

## 许可证

MIT
