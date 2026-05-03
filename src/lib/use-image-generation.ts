import { useCallback, useState } from "react";

import {
  convertToGeneratedImage,
  generateImage,
} from "./image-generation-client";
import { hasGeneratedImageSource, hydrateReferenceImages, loadTasks, moduleTitle, saveTasks } from "./task-store";
import type { GeneratedImage, ModuleId, Task } from "./task-store";

export interface ImageGenerationState {
  isGenerating: boolean;
  currentModule: ModuleId | null;
  progress: number;
  error: string | null;
}

export interface UseImageGenerationReturn {
  state: ImageGenerationState;
  generateImages: (task: Task) => Promise<void>;
  reset: () => void;
}

function getSourceText(task: Task, moduleId: ModuleId): string {
  const { textContent } = task;

  switch (moduleId) {
    case "translation":
      return [textContent.prompt1, textContent.prompt2, textContent.prompt3, textContent.prompt4].join("\n");
    case "grammar":
    case "summary":
      return [textContent.grammar.tense, textContent.grammar.voice, textContent.grammar.structure].join("\n");
    case "vocabulary":
      return textContent.vocabulary
        .map(
          (item, index) =>
            `${index + 1}. ${item.word} ${item.phonetic}\n词性：${item.partOfSpeech}\n释义：${item.meaning}\n例句：${item.example}\n译文：${item.translation}`,
        )
        .join("\n\n");
    case "ielts":
      return Object.entries(textContent.ielts)
        .map(([key, value]) => `${key}\n${value}`)
        .join("\n\n");
    default:
      return "";
  }
}

function updateTaskSteps(task: Task, moduleId: ModuleId, status: "running" | "done" | "error"): Task {
  return {
    ...task,
    steps: task.steps.map((step) => (step.moduleId === moduleId ? { ...step, status } : step)),
  };
}

function addTaskLog(task: Task, level: "info" | "success" | "error", message: string): Task {
  return {
    ...task,
    logs: [
      {
        id: `log-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        level,
        message,
        createdAt: new Date().toISOString(),
      },
      ...task.logs,
    ],
  };
}

function computeProgress(task: Task): number {
  const generationSteps = task.steps.filter((step) => step.stage === "generation");
  const doneSteps = generationSteps.filter((step) => step.status === "done");
  return generationSteps.length ? Math.round((doneSteps.length / generationSteps.length) * 100) : 0;
}

function mergeGeneratedImage(
  task: Task,
  moduleId: ModuleId,
  image: GeneratedImage,
  status: "generating" | "completed" | "failed" = "generating",
): Task {
  const allGenerationStepsCompleted = task.steps
    .filter((step) => step.stage === "generation")
    .every((step) => step.status === "done");
  const nextStatus = status === "generating" && allGenerationStepsCompleted ? "completed" : status;
  const now = new Date().toISOString();
  const nextTask = {
    ...task,
    generatedImages: {
      ...task.generatedImages,
      [moduleId]: image,
    },
    status: nextStatus,
    currentStage: nextStatus === "completed" ? "done" as const : nextStatus === "failed" ? "failed" as const : "generation" as const,
    resumeRoute: nextStatus === "completed" ? "result" as const : task.resumeRoute,
    targetModules: nextStatus === "completed" ? undefined : task.targetModules,
    completedAt: nextStatus === "completed" ? task.completedAt ?? now : task.completedAt,
    updatedAt: now,
  };

  return {
    ...nextTask,
    progress: computeProgress(nextTask),
  };
}

function saveUpdatedTask(updatedTask: Task): boolean {
  const tasks = loadTasks();
  const taskIndex = tasks.findIndex((item) => item.id === updatedTask.id);
  if (taskIndex < 0) {
    return false;
  }

  tasks[taskIndex] = updatedTask;
  return saveTasks(tasks);
}

export function getTargetModulesForImageGeneration(task: Task): ModuleId[] {
  if (task.targetModules?.length) {
    return task.targetModules;
  }

  const runningOrPendingModules = task.steps
    .filter((step) => step.stage === "generation" && step.status !== "done" && step.moduleId)
    .map((step) => step.moduleId as ModuleId);

  if (runningOrPendingModules.length) {
    return runningOrPendingModules.filter((moduleId) => !hasGeneratedImageSource(task.generatedImages[moduleId]));
  }

  return task.modules.filter((moduleId) => !hasGeneratedImageSource(task.generatedImages[moduleId]));
}

function completeGenerationFromExistingImages(task: Task): Task {
  const now = new Date().toISOString();
  const steps = task.steps.map((step) => {
    if (step.stage !== "generation" || !step.moduleId || !hasGeneratedImageSource(task.generatedImages[step.moduleId])) {
      return step;
    }

    return { ...step, status: "done" as const };
  });
  const allGenerationStepsCompleted = steps
    .filter((step) => step.stage === "generation")
    .every((step) => step.status === "done");
  const nextTask: Task = {
    ...task,
    steps,
    status: allGenerationStepsCompleted ? "completed" : "generating",
    currentStage: allGenerationStepsCompleted ? "done" : "generation",
    resumeRoute: allGenerationStepsCompleted ? "result" : "task",
    targetModules: allGenerationStepsCompleted ? undefined : task.targetModules,
    progress: computeProgress({ ...task, steps }),
    updatedAt: now,
    completedAt: allGenerationStepsCompleted ? task.completedAt ?? now : task.completedAt,
  };

  if (!allGenerationStepsCompleted) {
    return nextTask;
  }

  return addTaskLog(nextTask, "success", "所有图片已生成完成，任务已自动收敛到完成状态。");
}

async function persistGeneratedImage(
  taskId: string,
  image: GeneratedImage,
): Promise<{ image: GeneratedImage; synced: boolean; uploadError?: string }> {
  try {
    const { saveImage } = await import("./image-store");
    const uploadResult = await saveImage("generated", image.id, image.fileName, image.dataUrl);

    if (uploadResult.success && !uploadResult.localOnly) {
      console.log(`图片 ${image.fileName} 已上传到云端`);
      return {
        image: uploadResult.url ? { ...image, publicUrl: uploadResult.url } : image,
        synced: true,
      };
    }

    if (uploadResult.localOnly) {
      console.log(`图片 ${image.fileName} 仅保存在本地`);
      return {
        image,
        synced: false,
        uploadError: uploadResult.error || "仅保存在本地，未成功上传到 Supabase。",
      };
    }

    console.error(`图片 ${image.fileName} 上传失败:`, uploadResult.error);
    return {
      image,
      synced: false,
      uploadError: uploadResult.error || "上传到 Supabase 失败。",
    };
  } catch (uploadError) {
    console.error(`图片 ${image.fileName} 上传出错:`, uploadError);
    return {
      image,
      synced: false,
      uploadError: uploadError instanceof Error ? uploadError.message : "上传到 Supabase 时发生未知错误。",
    };
  }
}

export function useImageGeneration(onTaskUpdate?: (task: Task) => void): UseImageGenerationReturn {
  const [state, setState] = useState<ImageGenerationState>({
    isGenerating: false,
    currentModule: null,
    progress: 0,
    error: null,
  });

  const reset = useCallback(() => {
    setState({
      isGenerating: false,
      currentModule: null,
      progress: 0,
      error: null,
    });
  }, []);

  const generateImages = useCallback(
    async (task: Task) => {
      if (state.isGenerating) return;
      const targetModules = getTargetModulesForImageGeneration(task);

      if (!targetModules.length) {
        const completedTask = completeGenerationFromExistingImages(task);
        if (!saveUpdatedTask(completedTask)) {
          throw new Error("任务记录丢失，无法保存图片生成结果。");
        }

        onTaskUpdate?.(completedTask);
        setState({
          isGenerating: false,
          currentModule: null,
          progress: completedTask.status === "completed" ? 100 : computeProgress(completedTask),
          error: completedTask.status === "completed" ? null : "没有找到可继续生成的图片模块，请刷新后重试。",
        });
        return;
      }

      setState({
        isGenerating: true,
        currentModule: targetModules[0] ?? null,
        progress: 0,
        error: null,
      });

      try {
        const hydratedReferenceImages = await hydrateReferenceImages(task.referenceImages);
        let updatedTask: Task = { ...task, referenceImages: hydratedReferenceImages };
        const generatedImages: Record<ModuleId, GeneratedImage> = {};
        let failedCount = 0;

        for (const [index, moduleId] of targetModules.entries()) {
          updatedTask = updateTaskSteps(updatedTask, moduleId, "running");
          updatedTask = addTaskLog(updatedTask, "info", `${moduleTitle(moduleId)}开始生成。`);
          saveUpdatedTask(updatedTask);

          setState({
            isGenerating: true,
            currentModule: moduleId,
            progress: Math.round((index / Math.max(targetModules.length, 1)) * 100),
            error: null,
          });

          const result = await generateImage({
            taskId: task.id,
            moduleId,
            textContent: task.textContent,
            bookName: task.bookName,
            originSentence: task.sentence,
            referenceImage: hydratedReferenceImages[moduleId]?.publicUrl ? undefined : hydratedReferenceImages[moduleId]?.dataUrl,
            referenceImageUrl: hydratedReferenceImages[moduleId]?.publicUrl,
          });

          if (result.success && result.imageDataUrl) {
            const generatedImage = convertToGeneratedImage(
              result.moduleId,
              result,
              task.bookName,
              getSourceText(task, result.moduleId),
            );
            const persisted = await persistGeneratedImage(task.id, generatedImage);

            generatedImages[result.moduleId] = persisted.image;
            updatedTask = updateTaskSteps(updatedTask, result.moduleId, "done");
            updatedTask = addTaskLog(updatedTask, "success", `${moduleTitle(result.moduleId)}生成完成。`);

            if (persisted.synced) {
              updatedTask = addTaskLog(updatedTask, "info", `${moduleTitle(result.moduleId)}已上传到 Supabase。`);
            } else {
              updatedTask = addTaskLog(
                updatedTask,
                "error",
                `${moduleTitle(result.moduleId)}已生成，但上传到 Supabase 失败：${persisted.uploadError || "未知错误"}。当前仅保存在本地，可稍后手动同步。`,
              );
            }

            updatedTask = mergeGeneratedImage(updatedTask, result.moduleId, persisted.image);
            saveUpdatedTask(updatedTask);
            continue;
          }

          failedCount += 1;
          updatedTask = updateTaskSteps(updatedTask, result.moduleId, "error");
          updatedTask = addTaskLog(
            updatedTask,
            "error",
            `${moduleTitle(result.moduleId)}生成失败：${result.error || "未知错误"}`,
          );
          saveUpdatedTask(updatedTask);
        }

        const allGenerationStepsCompleted = updatedTask.steps
          .filter((step) => step.stage === "generation")
          .every((step) => step.status === "done");
        const now = new Date().toISOString();
        updatedTask = {
          ...updatedTask,
          generatedImages: {
            ...task.generatedImages,
            ...generatedImages,
          },
          status: failedCount ? "failed" : allGenerationStepsCompleted ? "completed" : "generating",
          currentStage: failedCount ? "failed" : allGenerationStepsCompleted ? "done" : "generation",
          resumeRoute: allGenerationStepsCompleted ? "result" : "task",
          targetModules: allGenerationStepsCompleted ? undefined : task.targetModules,
          progress: computeProgress(updatedTask),
          updatedAt: now,
          completedAt: allGenerationStepsCompleted ? now : undefined,
        };

        const tasks = loadTasks();
        const latestTask = tasks.find((item) => item.id === task.id);
        if (latestTask) {
          const mergedGeneratedImages: Record<ModuleId, GeneratedImage> = {
            ...(latestTask.generatedImages as Record<ModuleId, GeneratedImage>),
            ...generatedImages,
          };
          updatedTask = {
            ...updatedTask,
            generatedImages: mergedGeneratedImages,
          };
        }

        if (!saveUpdatedTask(updatedTask)) {
          throw new Error("任务记录丢失，无法保存图片生成结果。");
        }

        onTaskUpdate?.(updatedTask);

        setState({
          isGenerating: false,
          currentModule: null,
          progress: Math.round((Object.keys(generatedImages).length / Math.max(targetModules.length, 1)) * 100),
          error: failedCount ? "部分图片生成失败，请查看任务日志并重试。" : null,
        });
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "图片生成失败";

        setState({
          isGenerating: false,
          currentModule: null,
          progress: 0,
          error: errorMessage,
        });

        const failedTask: Task = {
          ...addTaskLog(task, "error", `图片生成失败：${errorMessage}`),
          status: "failed",
          currentStage: "failed",
          updatedAt: new Date().toISOString(),
        };

        const tasks = loadTasks();
        const taskIndex = tasks.findIndex((item) => item.id === task.id);
        if (taskIndex >= 0) {
          tasks[taskIndex] = failedTask;
          saveTasks(tasks);
        }

        onTaskUpdate?.(failedTask);
      }
    },
    [onTaskUpdate, state.isGenerating],
  );

  return {
    state,
    generateImages,
    reset,
  };
}
