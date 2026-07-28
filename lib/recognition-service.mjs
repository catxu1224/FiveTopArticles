import { callDeepSeekRecognition, isDeepSeekConfigured } from "./deepseek-recognition.mjs";
import { createMockRecognition } from "./mock-recognition.mjs";

export function getRecognitionMode() {
  return String(process.env.MODEL_PROVIDER || "mock").trim().toLowerCase();
}

export function getRecognitionHealth() {
  const mode = getRecognitionMode();
  return {
    mode,
    model_configured: mode === "deepseek" ? isDeepSeekConfigured() : true,
    model: mode === "deepseek"
      ? process.env.DEEPSEEK_MODEL || "deepseek-v4-pro"
      : "greenlens-mock-recognizer-v1",
  };
}

export async function createRecognition(payload) {
  const mode = getRecognitionMode();
  if (mode === "mock") return createMockRecognition(payload);
  if (mode === "deepseek") return callDeepSeekRecognition(payload);

  const error = new Error(`不支持的 MODEL_PROVIDER：${mode}`);
  error.code = "INVALID_MODEL_PROVIDER";
  throw error;
}
