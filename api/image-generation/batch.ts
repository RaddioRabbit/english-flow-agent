import type { IncomingMessage, ServerResponse } from "node:http";
import type { ModuleId, ReferenceAsset, TextContent } from "../../src/lib/task-store";

export const config = {
  maxDuration: 300,
};

interface GenerateImagesBatchRequest {
  taskId: string;
  modules: ModuleId[];
  textContent: TextContent;
  bookName: string;
  originSentence: string;
  referenceImages: Record<ModuleId, ReferenceAsset | null>;
}

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  try {
    const body = (await readJsonBody(req)) as GenerateImagesBatchRequest;
    if (!body.taskId || !Array.isArray(body.modules) || !body.textContent) {
      sendJson(res, 400, { success: false, error: "缺少必要参数: taskId, modules, textContent", results: [] });
      return;
    }

    const { installAIFASTImageApiShim } = await import("../../server/aifast-image-api.js");
    const { generateModuleImage } = await import("../../server/image-generation-service.js");
    installAIFASTImageApiShim();

    const results = await Promise.all(body.modules.map(async (moduleId) =>
      generateModuleImage({
        taskId: body.taskId,
        moduleId,
        textContent: body.textContent,
        bookName: body.bookName,
        originSentence: body.originSentence,
        referenceImage: body.referenceImages?.[moduleId]?.dataUrl,
      }),
    ));

    sendJson(res, 200, {
      success: true,
      taskId: body.taskId,
      results,
      completedAt: new Date().toISOString(),
    });
  } catch (error) {
    sendJson(res, 500, {
      success: false,
      error: error instanceof Error ? error.message : "批量图像生成失败",
      results: [],
    });
  }
}

function readJsonBody(req: IncomingMessage & { body?: unknown }) {
  if (req.body && typeof req.body === "object") {
    return Promise.resolve(req.body);
  }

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
  res.end(JSON.stringify(payload));
}
