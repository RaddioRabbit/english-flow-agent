import type { Task, ModuleId } from "@/lib/task-store";
import { sentenceExplanationModuleOrder } from "@/lib/sentence-explanation-contract";
import type { LangGraphSentenceExplanationWorkflowSnapshot } from "@/lib/langgraph-workflow-contract";

const LANGGRAPH_SENTENCE_EXPLANATION_BASE_PATH = "/api/langgraph/sentence-explanation";
const LANGGRAPH_SENTENCE_EXPLANATION_TIMEOUT_MS = 360_000;

function pickBestImageSource(task: Task, moduleId: ModuleId) {
  const image = task.generatedImages?.[moduleId];
  if (!image) return "";
  return image.dataUrl || image.publicUrl || "";
}

function buildSentenceExplanationRequest(task: Task) {
  return {
    taskId: task.id,
    originalSentence: task.sentence,
    bookName: task.bookName,
    author: task.author,
    textContent: task.textContent,
    images: Object.fromEntries(
      sentenceExplanationModuleOrder
        .map((moduleId) => [moduleId, pickBestImageSource(task, moduleId)])
        .filter((entry): entry is [ModuleId, string] => Boolean(entry[1])),
    ) as Partial<Record<ModuleId, string>>,
  };
}

async function requestLangGraphWorkflow(path: string, init: RequestInit): Promise<LangGraphSentenceExplanationWorkflowSnapshot> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), LANGGRAPH_SENTENCE_EXPLANATION_TIMEOUT_MS);

  try {
    const response = await fetch(`${LANGGRAPH_SENTENCE_EXPLANATION_BASE_PATH}${path}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        ...init.headers,
      },
      signal: controller.signal,
    });
    const payload = (await response.json().catch(() => null)) as
      | (Partial<LangGraphSentenceExplanationWorkflowSnapshot> & { error?: string })
      | null;

    if (!response.ok) {
      throw new Error(payload?.error || `LangGraph 工作流请求失败（HTTP ${response.status}）。`);
    }

    if (!payload?.workflowId || !payload?.stage || !Array.isArray(payload.nodes)) {
      throw new Error("LangGraph 工作流接口返回了无效数据。");
    }

    return payload as LangGraphSentenceExplanationWorkflowSnapshot;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("LangGraph 工作流执行超时，请重试。");
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function startLangGraphSentenceExplanationWorkflow(task: Task) {
  return requestLangGraphWorkflow("/start", {
    method: "POST",
    body: JSON.stringify(buildSentenceExplanationRequest(task)),
  });
}

export async function resumeLangGraphSentenceExplanationWorkflow(workflowId: string, approved: boolean, editedPayload?: unknown) {
  return requestLangGraphWorkflow("/resume", {
    method: "POST",
    body: JSON.stringify({ workflowId, approved, editedPayload }),
  });
}

export async function retryLangGraphSentenceExplanationWorkflowNode(workflowId: string, nodeId: string) {
  return requestLangGraphWorkflow("/retry", {
    method: "POST",
    body: JSON.stringify({ workflowId, nodeId }),
  });
}

export async function getLangGraphSentenceExplanationWorkflowStatus(workflowId: string) {
  return requestLangGraphWorkflow(`/status/${encodeURIComponent(workflowId)}`, {
    method: "GET",
  });
}
