/**
 * Image Generation Client
 * 前端调用图像生成 API 的客户端
 */

import type {
  ModuleId,
  TextContent,
  ReferenceAsset,
  GeneratedImage,
} from "./task-store";
import { buildGeneratedImageFileName } from "./image-file-name";

export const IMAGE_GENERATION_REQUEST_TIMEOUT_MS = 360_000;

export interface GenerateImageRequest {
  taskId: string;
  moduleId: ModuleId;
  textContent: TextContent;
  bookName: string;
  originSentence: string;
  referenceImage?: string;
  referenceImageUrl?: string;
}

export interface GenerateImageResponse {
  success: boolean;
  moduleId: ModuleId;
  imageDataUrl?: string;
  error?: string;
  metadata: {
    promptLength: number;
    generatedAt: string;
  };
}

export interface GenerateImagesBatchRequest {
  taskId: string;
  modules: ModuleId[];
  textContent: TextContent;
  bookName: string;
  originSentence: string;
  referenceImages: Record<ModuleId, ReferenceAsset | null>;
}

export interface GenerateImagesBatchResponse {
  success: boolean;
  taskId: string;
  results: GenerateImageResponse[];
  completedAt: string;
}

async function fetchImageGenerationJson<T>(path: string, request: unknown): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), IMAGE_GENERATION_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
      signal: controller.signal,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: "请求失败" }));
      throw new Error(error.error || `HTTP ${response.status}`);
    }

    return response.json() as Promise<T>;
  } catch (error) {
    if (typeof error === "object" && error !== null && "name" in error && error.name === "AbortError") {
      throw new Error("图片生成请求超时，请稍后重试。");
    }

    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * 生成单张图片
 */
export async function generateImage(
  request: GenerateImageRequest
): Promise<GenerateImageResponse> {
  return fetchImageGenerationJson<GenerateImageResponse>("/api/image-generation/generate", request);
}

/**
 * 批量生成图片
 */
export async function generateImagesBatch(
  request: GenerateImagesBatchRequest
): Promise<GenerateImagesBatchResponse> {
  return fetchImageGenerationJson<GenerateImagesBatchResponse>("/api/image-generation/batch", request);
}

/**
 * 将 API 响应转换为 GeneratedImage 对象
 */
export function convertToGeneratedImage(
  moduleId: ModuleId,
  response: GenerateImageResponse,
  bookName: string,
  sourceText: string
): GeneratedImage {
  const moduleTitles: Record<ModuleId, string> = {
    translation: "句译对照图",
    grammar: "句式分析图",
    summary: "句式总结图",
    vocabulary: "词汇解析图",
    ielts: "雅思备考图",
  };

  const moduleSubtitles: Record<ModuleId, string> = {
    translation: "基于分句结果生成",
    grammar: "基于句式分析文本生成",
    summary: "基于句式分析文本生成",
    vocabulary: "基于词汇解析文本生成",
    ielts: "基于雅思备考建议文本生成",
  };

  return {
    id: `image-${moduleId}-${Date.now()}`,
    imageType: moduleId,
    title: moduleTitles[moduleId],
    subtitle: moduleSubtitles[moduleId],
    sourceText,
    fileName: buildGeneratedImageFileName(bookName, moduleId, new Date().toISOString().slice(0, 10)),
    dataUrl: response.imageDataUrl || "",
    createdAt: new Date().toISOString(),
  };
}
