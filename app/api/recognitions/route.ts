import {
  validateRecognitionRequest,
} from "@/lib/mock-recognition.mjs";
import { createRecognition } from "@/lib/recognition-service.mjs";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let payload: unknown;

  try {
    payload = await request.json();
  } catch {
    return Response.json(
      { status: "failed", error: { code: "INVALID_JSON", message: "请求体不是有效 JSON" } },
      { status: 400 },
    );
  }

  const validationError = validateRecognitionRequest(payload);
  if (validationError) {
    return Response.json(
      { status: "failed", error: { code: "VALIDATION_ERROR", message: validationError } },
      { status: 422 },
    );
  }

  try {
    return Response.json(await createRecognition(payload), {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    const code = error instanceof Error && "code" in error
      ? String(error.code)
      : "MODEL_CALL_FAILED";
    const message = error instanceof Error ? error.message : "模型调用失败";
    return Response.json(
      { status: "failed", error: { code, message } },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
