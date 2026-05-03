import type { IncomingMessage, ServerResponse } from "node:http";
import type { ModuleId, TextContent } from "../../src/lib/task-store";

export const config = {
  maxDuration: 300,
};

interface GenerateImageRequest {
  taskId: string;
  moduleId: ModuleId;
  textContent: TextContent;
  bookName: string;
  originSentence: string;
  referenceImage?: string;
  referenceImageUrl?: string;
}

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  try {
    const body = (await readJsonBody(req)) as GenerateImageRequest;
    if (!body.taskId || !body.moduleId || !body.textContent) {
      sendJson(res, 400, {
        success: false,
        moduleId: body.moduleId,
        error: "缺少必要参数: taskId, moduleId, textContent",
        metadata: { promptLength: 0, generatedAt: new Date().toISOString() },
      });
      return;
    }

    const { installAIFASTImageApiShim } = await import("../../server/aifast-image-api.js");
    const { generateModuleImage } = await import("../../server/image-generation-service.js");
    installAIFASTImageApiShim();

    const referenceImage = body.referenceImage || (body.referenceImageUrl ? await fetchImageAsDataUrl(body.referenceImageUrl) : undefined);
    const result = await generateModuleImage({
      taskId: body.taskId,
      moduleId: body.moduleId,
      textContent: body.textContent,
      bookName: body.bookName,
      originSentence: body.originSentence,
      referenceImage,
    });

    sendJson(res, result.success ? 200 : 500, result);
  } catch (error) {
    sendJson(res, 500, {
      success: false,
      error: error instanceof Error ? error.message : "图像生成失败",
      metadata: {
        promptLength: 0,
        generatedAt: new Date().toISOString(),
      },
    });
  }
}

async function fetchImageAsDataUrl(url: string) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`参考图下载失败: HTTP ${response.status}`);
  }

  const contentType = response.headers.get("content-type") || "image/png";
  const arrayBuffer = await response.arrayBuffer();
  return `data:${contentType};base64,${Buffer.from(arrayBuffer).toString("base64")}`;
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
