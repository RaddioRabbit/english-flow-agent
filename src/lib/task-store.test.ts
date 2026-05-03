import { describe, expect, it } from "vitest";

import { getTargetModulesForImageGeneration } from "./use-image-generation";
import { mergeTaskWithHydratedAssets, resolveTaskResumeRoute, type GeneratedImage, type Task, type TextContent } from "./task-store";

const textContent: TextContent = {
  translation: "translation",
  prompt1: "prompt 1",
  prompt2: "prompt 2",
  prompt3: "prompt 3",
  prompt4: "prompt 4",
  grammar: {
    tense: "tense",
    voice: "voice",
    structure: "structure",
  },
  vocabulary: [],
  ielts: {
    listening: "listening",
    speaking: "speaking",
    reading: "reading",
    writing: "writing",
  },
};

const generatedImage: GeneratedImage = {
  id: "image-1",
  imageType: "grammar",
  title: "句式分析图",
  subtitle: "4 宫格句式结构分析图",
  sourceText: "source",
  fileName: "image.png",
  dataUrl: "",
  publicUrl: "https://example.com/image.png",
  createdAt: "2026-04-30T00:00:00.000Z",
};

function createTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    sentence: "Example sentence.",
    bookName: "Example Book",
    author: "Example Author",
    modules: ["translation", "grammar", "summary", "vocabulary", "ielts"],
    referenceImages: {
      translation: null,
      grammar: null,
      summary: null,
      vocabulary: null,
      ielts: null,
    },
    textContent,
    generatedImages: {},
    steps: [],
    logs: [],
    status: "pending",
    progress: 0,
    currentStage: "pending",
    flowMode: "all",
    createdAt: "2026-04-30T00:00:00.000Z",
    updatedAt: "2026-04-30T00:00:00.000Z",
    ...overrides,
  };
}

describe("resolveTaskResumeRoute", () => {
  it("keeps active partial regeneration tasks on the generation progress page", () => {
    const task = createTask({
      status: "generating",
      currentStage: "generation",
      resumeRoute: "result",
      targetModules: ["ielts"],
      generatedImages: {
        grammar: generatedImage,
      },
    });

    expect(resolveTaskResumeRoute(task)).toBe("task");
  });

  it("resumes completed tasks with generated images on the result page", () => {
    const task = createTask({
      status: "completed",
      currentStage: "done",
      resumeRoute: "result",
      generatedImages: {
        grammar: generatedImage,
      },
    });

    expect(resolveTaskResumeRoute(task)).toBe("result");
  });
});

describe("mergeTaskWithHydratedAssets", () => {
  it("does not let stale hydration overwrite a newer completed generation state", () => {
    const staleGeneratingTask = createTask({
      status: "generating",
      currentStage: "generation",
      updatedAt: "2026-04-30T00:00:01.000Z",
      steps: [
        {
          id: "generate-grammar",
          stage: "generation",
          label: "生成句式分析图",
          status: "running",
          moduleId: "grammar",
        },
      ],
      generatedImages: {
        grammar: { ...generatedImage, dataUrl: "", publicUrl: "https://example.com/remote.png" },
      },
    });
    const completedTask = createTask({
      status: "completed",
      currentStage: "done",
      resumeRoute: "result",
      updatedAt: "2026-04-30T00:00:02.000Z",
      completedAt: "2026-04-30T00:00:02.000Z",
      steps: [
        {
          id: "generate-grammar",
          stage: "generation",
          label: "生成句式分析图",
          status: "done",
          moduleId: "grammar",
        },
      ],
      generatedImages: {
        grammar: { ...generatedImage, dataUrl: "data:image/png;base64,abc", publicUrl: "" },
      },
    });

    const merged = mergeTaskWithHydratedAssets(staleGeneratingTask, completedTask);

    expect(merged?.status).toBe("completed");
    expect(merged?.currentStage).toBe("done");
    expect(merged?.steps[0]?.status).toBe("done");
    expect(merged?.generatedImages.grammar?.dataUrl).toBe("data:image/png;base64,abc");
  });
});

describe("getTargetModulesForImageGeneration", () => {
  it("does not regenerate modules that already have images during implicit resume", () => {
    const task = createTask({
      modules: ["grammar"],
      status: "generating",
      steps: [
        {
          id: "generate-grammar",
          stage: "generation",
          label: "生成句式分析图",
          status: "running",
          moduleId: "grammar",
        },
      ],
      generatedImages: {
        grammar: generatedImage,
      },
    });

    expect(getTargetModulesForImageGeneration(task)).toEqual([]);
  });

  it("still regenerates explicit target modules even when an old image exists", () => {
    const task = createTask({
      modules: ["grammar"],
      targetModules: ["grammar"],
      status: "generating",
      steps: [
        {
          id: "generate-grammar",
          stage: "generation",
          label: "生成句式分析图",
          status: "running",
          moduleId: "grammar",
        },
      ],
      generatedImages: {
        grammar: generatedImage,
      },
    });

    expect(getTargetModulesForImageGeneration(task)).toEqual(["grammar"]);
  });
});
