import { IMAGE_GENERATION_SKILL_NAME } from "./image-generation-skill.js";
import { registerRuntimeSkill } from "./runtime-skill-registry.js";

type AIFASTSkillParams = {
  prompt?: unknown;
  reference_image?: unknown;
  ratio?: unknown;
  size?: unknown;
};

type AIFASTSkillResult = {
  image_data_url: string;
};

const MODEL_ENDPOINT_PATH = "/v1beta/models/gemini-3.1-flash-image-preview:generateContent";
const LEGACY_MODEL_ENDPOINT_PATH = "/v1/v1beta/models/gemini-3.1-flash-image-preview:generateContent";
const LEGACY_IMAGE_GENERATION_SKILL_NAME = "gemini-image-generation";
const DEFAULT_IMAGE_RATIO = "3:4";
const DEFAULT_IMAGE_SIZE = "1K";

let shimInstalled = false;

function addCandidate(urls: string[], rawUrl: string) {
  const normalized = rawUrl.trim();
  if (!normalized) return;

  try {
    const parsed = new URL(normalized);
    parsed.pathname = parsed.pathname.replace(/\/+$/, "");
    const finalUrl = parsed.toString();
    if (!urls.includes(finalUrl)) urls.push(finalUrl);
  } catch {
    // Ignore invalid configured URLs and let the caller report the final failure.
  }
}

function buildCandidateUrls(baseUrl?: string, openaiBaseUrl?: string) {
  const urls: string[] = [];
  const normalizedBaseUrl = (baseUrl || "https://aifast.site").trim().replace(/\/+$/, "");
  const normalizedOpenaiBaseUrl = (openaiBaseUrl || "").trim().replace(/\/+$/, "");

  const addFromBase = (candidateBaseUrl: string) => {
    if (!candidateBaseUrl) return;
    if (candidateBaseUrl.includes("generateContent")) {
      addCandidate(urls, candidateBaseUrl);
      return;
    }
    addCandidate(urls, `${candidateBaseUrl}${MODEL_ENDPOINT_PATH}`);
    addCandidate(urls, `${candidateBaseUrl}${LEGACY_MODEL_ENDPOINT_PATH}`);
  };

  addFromBase(normalizedBaseUrl);

  try {
    const parsedBase = new URL(normalizedBaseUrl);
    if (parsedBase.host === "api.aifast.site") {
      parsedBase.host = "aifast.site";
      addFromBase(parsedBase.toString().replace(/\/+$/, ""));
    }
  } catch {
    // Invalid base URL will be surfaced through failed candidates.
  }

  for (const candidate of [...urls]) {
    if (candidate.includes("/v1/v1beta/")) {
      addCandidate(urls, candidate.replace("/v1/v1beta/", "/v1beta/"));
    } else if (candidate.includes("/v1beta/")) {
      addCandidate(urls, candidate.replace("/v1beta/", "/v1/v1beta/"));
    }
  }

  if (normalizedOpenaiBaseUrl) {
    try {
      const parsedOpenai = new URL(normalizedOpenaiBaseUrl);
      if (parsedOpenai.pathname.endsWith("/v1")) {
        parsedOpenai.pathname = parsedOpenai.pathname.slice(0, -"/v1".length);
      }
      parsedOpenai.search = "";
      parsedOpenai.hash = "";
      addFromBase(parsedOpenai.toString().replace(/\/+$/, ""));
    } catch {
      // Ignore invalid optional fallback URL.
    }
  }

  return urls.sort((left, right) => candidatePriority(left) - candidatePriority(right));
}

function candidatePriority(candidateUrl: string) {
  const parsed = new URL(candidateUrl);
  const hostPriority = parsed.host === "aifast.site" ? 0 : parsed.host === "api.aifast.site" ? 1 : 2;
  const pathPriority = parsed.pathname.includes("/v1beta/") && !parsed.pathname.includes("/v1/v1beta/") ? 0 : 1;
  return hostPriority * 10 + pathPriority;
}

function parseDataUrl(dataUrl: string) {
  const match = dataUrl.match(/^data:(.+?);base64,(.+)$/);
  if (!match) {
    throw new Error("Invalid reference image data URL.");
  }

  return {
    mimeType: match[1],
    data: match[2],
  };
}

function extractImageDataUrl(payload: unknown) {
  const candidates = (payload as { candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> } }> })
    .candidates ?? [];

  for (const candidate of candidates) {
    for (const part of candidate.content?.parts ?? []) {
      const inlineData = part.inlineData;
      if (inlineData?.data) {
        return `data:${inlineData.mimeType || "image/png"};base64,${inlineData.data}`;
      }
    }
  }

  return "";
}

async function generateImageWithAIFAST({
  prompt,
  referenceImage,
  ratio,
  size,
}: {
  prompt: string;
  referenceImage?: string;
  ratio: string;
  size: string;
}): Promise<AIFASTSkillResult> {
  const apiKey = process.env.AIFAST_API_KEY;
  if (!apiKey) {
    throw new Error("AIFAST_API_KEY is not configured.");
  }

  const parts: Array<Record<string, unknown>> = [{ text: prompt }];
  if (referenceImage) {
    const reference = parseDataUrl(referenceImage);
    parts.push({
      inlineData: {
        mimeType: reference.mimeType,
        data: reference.data,
      },
    });
  }

  const payload = {
    contents: [{ parts }],
    generationConfig: {
      responseModalities: ["IMAGE"],
      imageConfig: {
        aspectRatio: ratio,
        imageSize: size,
      },
    },
  };

  const urls = buildCandidateUrls(process.env.AIFAST_BASE_URL, process.env.OPENAI_BASE_URL);
  const errors: string[] = [];

  for (const url of urls) {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    }).catch((error: unknown) => {
      errors.push(`${url}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    });

    if (!response) continue;

    const responseText = await response.text();
    if (!response.ok) {
      errors.push(`${url}: HTTP ${response.status} ${responseText.slice(0, 500)}`);
      continue;
    }

    const imageDataUrl = extractImageDataUrl(JSON.parse(responseText));
    if (!imageDataUrl) {
      errors.push(`${url}: no image data in response`);
      continue;
    }

    return { image_data_url: imageDataUrl };
  }

  throw new Error(`AIFAST image generation failed. ${errors.join(" | ")}`);
}

export function installAIFASTImageApiShim() {
  if (shimInstalled) return;

  const handler = async (rawParams: unknown) => {
    const params = rawParams as AIFASTSkillParams;
    const prompt = typeof params.prompt === "string" ? params.prompt.trim() : "";
    if (!prompt) {
      throw new Error(`Missing prompt for ${IMAGE_GENERATION_SKILL_NAME}.`);
    }

    return generateImageWithAIFAST({
      prompt,
      referenceImage: typeof params.reference_image === "string" ? params.reference_image : undefined,
      ratio: typeof params.ratio === "string" ? params.ratio : DEFAULT_IMAGE_RATIO,
      size: typeof params.size === "string" ? params.size : DEFAULT_IMAGE_SIZE,
    });
  };

  registerRuntimeSkill(IMAGE_GENERATION_SKILL_NAME, handler);
  registerRuntimeSkill(LEGACY_IMAGE_GENERATION_SKILL_NAME, handler);
  shimInstalled = true;
}
