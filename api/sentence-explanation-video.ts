import type { IncomingMessage, ServerResponse } from "node:http";
import type { SentenceExplanationVideoRequest } from "../src/lib/sentence-explanation-video-contract";

export const config = {
  maxDuration: 300,
};

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  try {
    const body = (await readJsonBody(req)) as SentenceExplanationVideoRequest;
    const { generateSentenceExplanationVideoMp4 } = await import(
      "../server/sentence-explanation-video-service.js"
    );

    const result = await generateSentenceExplanationVideoMp4(body);

    res.statusCode = 200;
    res.setHeader("content-type", result.mimeType);
    res.setHeader(
      "content-disposition",
      `attachment; filename="${encodeURIComponent(result.fileName)}"; filename*=UTF-8''${encodeURIComponent(result.fileName)}`,
    );
    res.end(result.buffer);
  } catch (error) {
    sendJson(res, 500, {
      error: error instanceof Error ? error.message : "MP4 视频生成失败，请稍后重试。",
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
