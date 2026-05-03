import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import type { SentenceExplanationRequest } from "../../src/lib/sentence-explanation-contract";

export type LangGraphWorkflowStage =
  | "input"
  | "explanation"
  | "human_review"
  | "image_generation"
  | "tts"
  | "video"
  | "xiaohongshu"
  | "finalized"
  | "failed";

export type WorkflowNodeStatus = "pending" | "running" | "done" | "waiting" | "skipped" | "error";

export interface WorkflowNodeSnapshot {
  id: string;
  label: string;
  status: WorkflowNodeStatus;
  startedAt?: string;
  completedAt?: string;
  error?: string;
}

export interface SentenceExplanationWorkflowInput {
  taskId?: string;
  sentence: string;
  bookName: string;
  author: string;
  explanationRequest?: SentenceExplanationRequest;
  options: {
    generateImages: boolean;
    generateTts: boolean;
    generateVideo: boolean;
    generateXiaohongshuCopy?: boolean;
  };
}

export interface WorkflowErrorSnapshot {
  node: string;
  message: string;
  recoverable: boolean;
  timestamp: string;
}

export interface HumanReviewSnapshot {
  required: boolean;
  approved: boolean;
  editedPayload?: unknown;
}

export interface EnglishFlowWorkflowSnapshot {
  workflowId: string;
  threadId: string;
  stage: LangGraphWorkflowStage;
  input: SentenceExplanationWorkflowInput;
  nodes: WorkflowNodeSnapshot[];
  humanReview: HumanReviewSnapshot;
  explanation?: unknown;
  images?: { byModuleId: Record<string, unknown>; failedModuleIds: string[] };
  tts?: { payload?: unknown; failedSegments?: string[] };
  video?: { plan?: unknown; output?: unknown };
  xiaohongshu?: { titles?: string[]; content?: string };
  errors: WorkflowErrorSnapshot[];
  checkpoints: Array<{ node: string; threadId: string; checkpointId?: string; createdAt: string }>;
  metadata: {
    startedAt: string;
    updatedAt: string;
    provider?: string;
    model?: string;
  };
}

interface WorkflowState extends EnglishFlowWorkflowSnapshot {
  failedNodeId?: string;
}

export interface WorkflowDependencies {
  generateExplanation: (input: SentenceExplanationWorkflowInput) => Promise<unknown>;
  generateImages: (state: EnglishFlowWorkflowSnapshot) => Promise<unknown>;
  generateTts: (state: EnglishFlowWorkflowSnapshot) => Promise<unknown>;
  generateVideo: (state: EnglishFlowWorkflowSnapshot) => Promise<unknown>;
  generateXiaohongshuCopy: (state: EnglishFlowWorkflowSnapshot) => Promise<unknown>;
}

export interface CompiledSentenceExplanationWorkflow {
  name: "english-flow-sentence-explanation";
  graph: ReturnType<StateGraph<typeof WorkflowAnnotation.State>["compile"]>;
}

const NODE_DEFINITIONS: Array<{ id: string; label: string }> = [
  { id: "validate_input", label: "Validate input" },
  { id: "sentence_explanation", label: "Generate sentence explanation" },
  { id: "human_review", label: "Human review checkpoint" },
  { id: "image_generation", label: "Generate images" },
  { id: "tts", label: "Generate TTS" },
  { id: "video", label: "Generate video" },
  { id: "xiaohongshu", label: "Generate Xiaohongshu copy" },
  { id: "finalize", label: "Finalize workflow" },
];

const WorkflowAnnotation = Annotation.Root({
  workflowId: Annotation<string>,
  threadId: Annotation<string>,
  stage: Annotation<LangGraphWorkflowStage>,
  input: Annotation<SentenceExplanationWorkflowInput>,
  nodes: Annotation<WorkflowNodeSnapshot[]>,
  humanReview: Annotation<HumanReviewSnapshot>,
  explanation: Annotation<unknown | undefined>,
  images: Annotation<EnglishFlowWorkflowSnapshot["images"] | undefined>,
  tts: Annotation<EnglishFlowWorkflowSnapshot["tts"] | undefined>,
  video: Annotation<EnglishFlowWorkflowSnapshot["video"] | undefined>,
  xiaohongshu: Annotation<EnglishFlowWorkflowSnapshot["xiaohongshu"] | undefined>,
  errors: Annotation<WorkflowErrorSnapshot[]>,
  checkpoints: Annotation<EnglishFlowWorkflowSnapshot["checkpoints"]>,
  metadata: Annotation<EnglishFlowWorkflowSnapshot["metadata"]>,
  failedNodeId: Annotation<string | undefined>,
});

const workflowStore = new Map<string, EnglishFlowWorkflowSnapshot>();

function ensureAbortSignalCompatibility() {
  const prototype = globalThis.AbortSignal?.prototype as (AbortSignal & { throwIfAborted?: () => void }) | undefined;
  if (prototype && typeof prototype.throwIfAborted !== "function") {
    prototype.throwIfAborted = function throwIfAborted() {
      if (this.aborted) throw this.reason ?? new Error("This operation was aborted.");
    };
  }
}

function now() {
  return new Date().toISOString();
}

function createId(prefix: string) {
  return `${prefix}-${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`;
}

function createInitialNodes(): WorkflowNodeSnapshot[] {
  return NODE_DEFINITIONS.map((node) => ({ ...node, status: "pending" }));
}

function updateNode(
  nodes: WorkflowNodeSnapshot[],
  nodeId: string,
  patch: Partial<WorkflowNodeSnapshot>,
): WorkflowNodeSnapshot[] {
  return nodes.map((node) => (node.id === nodeId ? { ...node, ...patch } : node));
}

function markRunning(state: WorkflowState, nodeId: string): WorkflowState {
  return {
    ...state,
    nodes: updateNode(state.nodes, nodeId, { status: "running", startedAt: now(), error: undefined }),
    metadata: { ...state.metadata, updatedAt: now() },
  };
}

function markDone(state: WorkflowState, nodeId: string): WorkflowState {
  return {
    ...state,
    nodes: updateNode(state.nodes, nodeId, { status: "done", completedAt: now(), error: undefined }),
    metadata: { ...state.metadata, updatedAt: now() },
  };
}

function markSkipped(state: WorkflowState, nodeId: string): WorkflowState {
  return {
    ...state,
    nodes: updateNode(state.nodes, nodeId, { status: "skipped", completedAt: now(), error: undefined }),
    metadata: { ...state.metadata, updatedAt: now() },
  };
}

function markWaiting(state: WorkflowState, nodeId: string): WorkflowState {
  return {
    ...state,
    nodes: updateNode(state.nodes, nodeId, { status: "waiting", completedAt: now(), error: undefined }),
    checkpoints: [...state.checkpoints, { node: nodeId, threadId: state.threadId, createdAt: now() }],
    metadata: { ...state.metadata, updatedAt: now() },
  };
}

function markError(state: WorkflowState, nodeId: string, error: unknown): WorkflowState {
  const message = error instanceof Error ? error.message : String(error);
  return {
    ...state,
    stage: "failed",
    failedNodeId: nodeId,
    nodes: updateNode(state.nodes, nodeId, { status: "error", completedAt: now(), error: message }),
    errors: [...state.errors, { node: nodeId, message, recoverable: true, timestamp: now() }],
    metadata: { ...state.metadata, updatedAt: now() },
  };
}

function toSnapshot(state: WorkflowState): EnglishFlowWorkflowSnapshot {
  const { failedNodeId: _failedNodeId, ...snapshot } = state;
  return snapshot;
}

function saveSnapshot(state: WorkflowState) {
  const snapshot = toSnapshot(state);
  workflowStore.set(snapshot.workflowId, snapshot);
  return snapshot;
}

function createInitialState(input: SentenceExplanationWorkflowInput, workflowId = createId("lgwf")): WorkflowState {
  const timestamp = now();
  return {
    workflowId,
    threadId: workflowId,
    stage: "input",
    input,
    nodes: createInitialNodes(),
    humanReview: { required: true, approved: false },
    errors: [],
    checkpoints: [],
    metadata: { startedAt: timestamp, updatedAt: timestamp },
  };
}

function createDefaultDependencies(): WorkflowDependencies {
  return {
    generateExplanation: async () => {
      throw new Error("LangGraph sentence explanation dependency is not configured.");
    },
    generateImages: async () => ({}),
    generateTts: async () => ({}),
    generateVideo: async () => ({}),
    generateXiaohongshuCopy: async () => ({}),
  };
}

function mergeDependencies(deps: Partial<WorkflowDependencies> = {}): WorkflowDependencies {
  return { ...createDefaultDependencies(), ...deps };
}

function assertValidInput(input: SentenceExplanationWorkflowInput) {
  if (!input.sentence?.trim()) throw new Error("缺少英语原句，无法启动 LangGraph 工作流。");
  if (!input.bookName?.trim()) throw new Error("缺少书名，无法启动 LangGraph 工作流。");
  if (!input.author?.trim()) throw new Error("缺少作者，无法启动 LangGraph 工作流。");
}

function getNextAfterHumanReview(state: WorkflowState) {
  return state.humanReview.approved ? "image_generation" : END;
}

export function createSentenceExplanationWorkflow(
  deps: Partial<WorkflowDependencies> = {},
): CompiledSentenceExplanationWorkflow {
  ensureAbortSignalCompatibility();
  const dependencies = mergeDependencies(deps);

  const graph = new StateGraph(WorkflowAnnotation)
    .addNode("validate_input", async (state: WorkflowState) => {
      let next = markRunning(state, "validate_input");
      try {
        assertValidInput(next.input);
        next = markDone(next, "validate_input");
        return { ...next, stage: "explanation" as const };
      } catch (error) {
        return markError(next, "validate_input", error);
      }
    })
    .addNode("sentence_explanation", async (state: WorkflowState) => {
      if (state.stage === "failed") return state;
      let next = markRunning(state, "sentence_explanation");
      try {
        const explanation = next.explanation ?? (await dependencies.generateExplanation(next.input));
        next = markDone({ ...next, explanation }, "sentence_explanation");
        return { ...next, stage: "human_review" as const };
      } catch (error) {
        return markError(next, "sentence_explanation", error);
      }
    })
    .addNode("human_review", async (state: WorkflowState) => {
      if (state.stage === "failed") return state;
      if (state.humanReview.approved) {
        return markDone(state, "human_review");
      }
      return markWaiting({ ...state, stage: "human_review" }, "human_review");
    })
    .addNode("image_generation_node", async (state: WorkflowState) => {
      if (state.stage === "failed") return state;
      if (!state.input.options.generateImages) {
        return markSkipped(state, "image_generation");
      }
      let next = markRunning(state, "image_generation");
      try {
        const images = await dependencies.generateImages(toSnapshot(next));
        next = markDone({ ...next, images: { byModuleId: { result: images }, failedModuleIds: [] } }, "image_generation");
        return { ...next, stage: "tts" as const };
      } catch (error) {
        return markError(next, "image_generation", error);
      }
    })
    .addNode("tts_node", async (state: WorkflowState) => {
      if (state.stage === "failed") return state;
      if (!state.input.options.generateTts) {
        return markSkipped(state, "tts");
      }
      let next = markRunning(state, "tts");
      try {
        const tts = await dependencies.generateTts(toSnapshot(next));
        next = markDone({ ...next, tts: { payload: tts, failedSegments: [] } }, "tts");
        return { ...next, stage: "video" as const };
      } catch (error) {
        return markError(next, "tts", error);
      }
    })
    .addNode("video_node", async (state: WorkflowState) => {
      if (state.stage === "failed") return state;
      if (!state.input.options.generateVideo) {
        return markSkipped(state, "video");
      }
      let next = markRunning(state, "video");
      try {
        const video = await dependencies.generateVideo(toSnapshot(next));
        next = markDone({ ...next, video: { output: video } }, "video");
        return { ...next, stage: "xiaohongshu" as const };
      } catch (error) {
        return markError(next, "video", error);
      }
    })
    .addNode("xiaohongshu_node", async (state: WorkflowState) => {
      if (state.stage === "failed") return state;
      if (!state.input.options.generateXiaohongshuCopy) {
        return markSkipped(state, "xiaohongshu");
      }
      let next = markRunning(state, "xiaohongshu");
      try {
        const copy = (await dependencies.generateXiaohongshuCopy(toSnapshot(next))) as { titles?: string[]; content?: string };
        next = markDone({ ...next, xiaohongshu: { titles: copy.titles ?? [], content: copy.content ?? "" } }, "xiaohongshu");
        return { ...next, stage: "finalized" as const };
      } catch (error) {
        return markError(next, "xiaohongshu", error);
      }
    })
    .addNode("finalize", async (state: WorkflowState) => {
      if (state.stage === "failed") return state;
      return markDone({ ...state, stage: "finalized" }, "finalize");
    })
    .addEdge(START, "validate_input")
    .addEdge("validate_input", "sentence_explanation")
    .addEdge("sentence_explanation", "human_review")
    .addConditionalEdges("human_review", getNextAfterHumanReview, {
      image_generation: "image_generation_node",
      [END]: END,
    })
    .addEdge("image_generation_node", "tts_node")
    .addEdge("tts_node", "video_node")
    .addEdge("video_node", "xiaohongshu_node")
    .addEdge("xiaohongshu_node", "finalize")
    .addEdge("finalize", END)
    .compile();

  return { name: "english-flow-sentence-explanation", graph };
}

export async function startSentenceExplanationWorkflow(
  input: SentenceExplanationWorkflowInput,
  deps: Partial<WorkflowDependencies> = {},
) {
  const workflow = createSentenceExplanationWorkflow(deps);
  const result = (await workflow.graph.invoke(createInitialState(input))) as WorkflowState;
  return saveSnapshot(result);
}

export async function resumeSentenceExplanationWorkflow(
  workflowId: string,
  review: { approved: boolean; editedPayload?: unknown },
  deps: Partial<WorkflowDependencies> = {},
) {
  const existing = workflowStore.get(workflowId);
  if (!existing) throw new Error(`LangGraph workflow not found: ${workflowId}`);

  const workflow = createSentenceExplanationWorkflow(deps);
  const state: WorkflowState = {
    ...existing,
    humanReview: { required: true, approved: review.approved, editedPayload: review.editedPayload },
  };
  const result = (await workflow.graph.invoke(state)) as WorkflowState;
  return saveSnapshot(result);
}

export async function retrySentenceExplanationWorkflowNode(
  workflowId: string,
  nodeId: string,
  deps: Partial<WorkflowDependencies> = {},
) {
  const existing = workflowStore.get(workflowId);
  if (!existing) throw new Error(`LangGraph workflow not found: ${workflowId}`);

  const resetNodes = existing.nodes.map((node) =>
    node.id === nodeId ? { ...node, status: "pending" as WorkflowNodeStatus, error: undefined } : node,
  );
  const retryState: WorkflowState = {
    ...existing,
    stage: nodeId === "sentence_explanation" ? "explanation" : existing.stage,
    nodes: resetNodes,
    errors: existing.errors.filter((error) => error.node !== nodeId),
  };

  const workflow = createSentenceExplanationWorkflow(deps);
  const result = (await workflow.graph.invoke(retryState)) as WorkflowState;
  return saveSnapshot(result);
}

export function getSentenceExplanationWorkflowStatus(workflowId: string) {
  return workflowStore.get(workflowId) ?? null;
}

export function clearSentenceExplanationWorkflowStore() {
  workflowStore.clear();
}
