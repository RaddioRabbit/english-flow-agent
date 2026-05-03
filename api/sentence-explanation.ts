import type { IncomingMessage, ServerResponse } from "node:http";
import type { SentenceExplanationRequest } from "../src/lib/sentence-explanation-contract";

export const config = {
  maxDuration: 300,
};

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  try {
    const body = (await readJsonBody(req)) as SentenceExplanationRequest;
    const { installEnglishSentenceExplanationSkillShim } = await import(
      "../server/english-sentence-explanation-skill-shim.js"
    );
    const { generateSentenceExplanation } = await import(
      "../server/sentence-explanation-service.js"
    );

    installEnglishSentenceExplanationSkillShim(process.env);
    const result = await generateSentenceExplanation(body);
    sendJson(res, 200, result);
  } catch (error) {
    sendJson(res, 500, {
      error: error instanceof Error ? error.message : "句子讲解生成失败，请稍后重试。",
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
