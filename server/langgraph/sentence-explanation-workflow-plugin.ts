import type { IncomingMessage, ServerResponse } from "node:http";
import type { Connect, Plugin } from "vite";
import type { SentenceExplanationRequest } from "../../src/lib/sentence-explanation-contract";
import { generateSentenceExplanation } from "../sentence-explanation-service";
import {
  getSentenceExplanationWorkflowStatus,
  resumeSentenceExplanationWorkflow,
  retrySentenceExplanationWorkflowNode,
  startSentenceExplanationWorkflow,
  type SentenceExplanationWorkflowInput,
} from "./sentence-explanation-workflow";

const LANGGRAPH_SENTENCE_EXPLANATION_BASE_PATH = "/api/langgraph/sentence-explanation";

interface ResumeWorkflowRequest {
  workflowId: string;
  approved: boolean;
  editedPayload?: unknown;
}

interface RetryWorkflowRequest {
  workflowId: string;
  nodeId: string;
}

export function sentenceExplanationLangGraphApiPlugin(): Plugin {
  return {
    name: "sentence-explanation-langgraph-api",
    configureServer(server) {
      attachSentenceExplanationLangGraphMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachSentenceExplanationLangGraphMiddleware(server.middlewares);
    },
  };
}

export function isSentenceExplanationLangGraphApiRequest(url: string | undefined) {
  if (!url) return false;

  try {
    return new URL(url, "http://localhost").pathname.startsWith(LANGGRAPH_SENTENCE_EXPLANATION_BASE_PATH);
  } catch {
    return false;
  }
}

function attachSentenceExplanationLangGraphMiddleware(middlewares: Connect.Server) {
  middlewares.use(async (req, res, next) => {
    if (!isSentenceExplanationLangGraphApiRequest(req.url)) {
      next();
      return;
    }

    const pathname = getRequestPathname(req.url);

    try {
      if (pathname.endsWith("/start")) {
        await handleStartRequest(req, res);
        return;
      }

      if (pathname.endsWith("/resume")) {
        await handleResumeRequest(req, res);
        return;
      }

      if (pathname.endsWith("/retry")) {
        await handleRetryRequest(req, res);
        return;
      }

      if (pathname.includes("/status/")) {
        handleStatusRequest(req, res, pathname);
        return;
      }

      sendJson(res, 404, { error: "LangGraph workflow endpoint not found." });
    } catch (error) {
      sendJson(res, 500, {
        error: error instanceof Error ? error.message : "LangGraph 句子讲解工作流执行失败。",
      });
    }
  });
}

async function handleStartRequest(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  const body = (await readJsonBody(req)) as SentenceExplanationRequest;
  const workflowInput = buildWorkflowInput(body);
  const snapshot = await startSentenceExplanationWorkflow(workflowInput, {
    generateExplanation: async (input) => generateSentenceExplanation(input.explanationRequest ?? body),
  });

  sendJson(res, 200, snapshot);
}

async function handleResumeRequest(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  const body = (await readJsonBody(req)) as ResumeWorkflowRequest;
  const snapshot = await resumeSentenceExplanationWorkflow(body.workflowId, {
    approved: body.approved,
    editedPayload: body.editedPayload,
  });
  sendJson(res, 200, snapshot);
}

async function handleRetryRequest(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  const body = (await readJsonBody(req)) as RetryWorkflowRequest;
  const existing = getSentenceExplanationWorkflowStatus(body.workflowId);
  const snapshot = await retrySentenceExplanationWorkflowNode(body.workflowId, body.nodeId, {
    generateExplanation: async (input) => generateSentenceExplanation(input.explanationRequest ?? existing?.input.explanationRequest),
  });
  sendJson(res, 200, snapshot);
}

function handleStatusRequest(req: IncomingMessage, res: ServerResponse, pathname: string) {
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  const workflowId = decodeURIComponent(pathname.split("/status/")[1] || "");
  const snapshot = workflowId ? getSentenceExplanationWorkflowStatus(workflowId) : null;
  if (!snapshot) {
    sendJson(res, 404, { error: "LangGraph workflow not found." });
    return;
  }

  sendJson(res, 200, snapshot);
}

function buildWorkflowInput(request: SentenceExplanationRequest): SentenceExplanationWorkflowInput {
  return {
    taskId: request.taskId,
    sentence: request.originalSentence,
    bookName: request.bookName,
    author: request.author,
    explanationRequest: request,
    options: {
      generateImages: false,
      generateTts: false,
      generateVideo: false,
      generateXiaohongshuCopy: false,
    },
  };
}

function getRequestPathname(url: string | undefined) {
  try {
    return new URL(url || "", "http://localhost").pathname;
  } catch {
    return "";
  }
}

function readJsonBody(req: IncomingMessage) {
  return new Promise<unknown>((resolve, reject) => {
    let raw = "";

    req.on("data", (chunk) => {
      raw += chunk;
    });

    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (error) {
        reject(error);
      }
    });

    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown) {
  res.statusCode = statusCode;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("x-english-flow-orchestrator", "langgraph");
  res.end(JSON.stringify(payload));
}
