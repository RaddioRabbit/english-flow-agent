import type { SentenceExplanationRequest, SentenceExplanationResponse } from "@/lib/sentence-explanation-contract";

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

export type LangGraphWorkflowNodeStatus = "pending" | "running" | "done" | "waiting" | "skipped" | "error";

export interface LangGraphWorkflowNodeSnapshot {
  id: string;
  label: string;
  status: LangGraphWorkflowNodeStatus;
  startedAt?: string;
  completedAt?: string;
  error?: string;
}

export interface LangGraphSentenceExplanationWorkflowInput {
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

export interface LangGraphWorkflowErrorSnapshot {
  node: string;
  message: string;
  recoverable: boolean;
  timestamp: string;
}

export interface LangGraphHumanReviewSnapshot {
  required: boolean;
  approved: boolean;
  editedPayload?: unknown;
}

export interface LangGraphSentenceExplanationWorkflowSnapshot {
  workflowId: string;
  threadId: string;
  stage: LangGraphWorkflowStage;
  input: LangGraphSentenceExplanationWorkflowInput;
  nodes: LangGraphWorkflowNodeSnapshot[];
  humanReview: LangGraphHumanReviewSnapshot;
  explanation?: SentenceExplanationResponse;
  images?: { byModuleId: Record<string, unknown>; failedModuleIds: string[] };
  tts?: { payload?: unknown; failedSegments?: string[] };
  video?: { plan?: unknown; output?: unknown };
  xiaohongshu?: { titles?: string[]; content?: string };
  errors: LangGraphWorkflowErrorSnapshot[];
  checkpoints: Array<{ node: string; threadId: string; checkpointId?: string; createdAt: string }>;
  metadata: {
    startedAt: string;
    updatedAt: string;
    provider?: string;
    model?: string;
  };
}
