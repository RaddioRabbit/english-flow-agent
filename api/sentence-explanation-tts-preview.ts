import type { IncomingMessage, ServerResponse } from "node:http";
import type { SentenceExplanationTtsPreviewRequest } from "../src/lib/sentence-explanation-tts-contract";

export const config = {
  maxDuration: 60,
};

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  try {
    const body = (await readJsonBody(req)) as SentenceExplanationTtsPreviewRequest;
    const { installSentenceExplanationTtsSkillShim } = await import(
      "../server/sentence-explanation-tts-skill-shim.js"
    );
    const { previewSentenceExplanationTts } = await import(
      "../server/sentence-explanation-tts-service.js"
    );

    installSentenceExplanationTtsSkillShim(process.env);
    const result = await previewSentenceExplanationTts(body);
    sendJson(res, 200, result);
  } catch (error) {
    sendJson(res, 500, {
      error: error instanceof Error ? error.message : "语音试听生成失败，请稍后重试。",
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
