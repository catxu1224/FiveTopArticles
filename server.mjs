import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import {
  validateRecognitionRequest,
} from "./lib/mock-recognition.mjs";
import {
  createRecognition,
  getRecognitionHealth,
} from "./lib/recognition-service.mjs";
import {
  createKnowledgeDocument,
  getKnowledgeDocument,
  getKnowledgePdf,
  listKnowledgeDocuments,
  startKnowledgeDocumentParsing,
  updateKnowledgeDraftRule,
} from "./lib/knowledge-store.mjs";

const projectDir = path.dirname(fileURLToPath(import.meta.url));
try {
  loadEnvFile(path.join(projectDir, ".env.local"));
} catch (error) {
  if (error?.code !== "ENOENT") throw error;
}
const htmlPath = path.join(projectDir, "greenloan-demo.html");
const port = Number(process.env.PORT || process.env.GREENLENS_PORT || 4178);
const host = process.env.HOST || "0.0.0.0";

function sendJson(response, statusCode, value) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type,X-File-Name",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
  });
  response.end(JSON.stringify(value, null, 2));
}

async function readJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 1024 * 1024) throw new Error("PAYLOAD_TOO_LARGE");
  }
  return JSON.parse(body || "{}");
}

async function readBuffer(request, maxBytes = 40 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new Error("PAYLOAD_TOO_LARGE");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function knowledgeErrorStatus(error) {
  if (error?.code === "DOCUMENT_NOT_FOUND") return 404;
  if (error?.code === "RULE_NOT_FOUND") return 404;
  if (error?.code === "DOCUMENT_NOT_READY") return 409;
  if (error?.code === "INVALID_DOCUMENT_ID" || error?.code === "INVALID_PDF") return 400;
  if (error?.code === "PARSER_TIMEOUT") return 504;
  if (["PARSER_UNAVAILABLE", "PARSER_FAILED"].includes(error?.code)) return 500;
  return 500;
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || "/", `http://${request.headers.host || "127.0.0.1"}`);

  if (request.method === "OPTIONS") {
    response.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type,X-File-Name",
      "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
    });
    response.end();
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/health") {
    const recognition = getRecognitionHealth();
    sendJson(response, 200, {
      status: "ok",
      service: "greenlens-recognition-api",
      ...recognition,
      timestamp: new Date().toISOString(),
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/knowledge/documents") {
    try {
      sendJson(response, 200, {
        status: "succeeded",
        documents: await listKnowledgeDocuments(),
      });
    } catch (error) {
      sendJson(response, 500, {
        status: "failed",
        error: { code: "KNOWLEDGE_LIST_FAILED", message: error.message },
      });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/knowledge/documents") {
    try {
      const contentType = String(request.headers["content-type"] || "").split(";")[0];
      if (contentType !== "application/pdf") {
        sendJson(response, 415, {
          status: "failed",
          error: { code: "UNSUPPORTED_FILE_TYPE", message: "当前真实解析功能仅支持 PDF 文件" },
        });
        return;
      }
      const encodedFilename = String(request.headers["x-file-name"] || "未命名规则文件.pdf");
      let filename = encodedFilename;
      try {
        filename = decodeURIComponent(encodedFilename);
      } catch {
        // Retain the header value when it is not URL encoded.
      }
      const buffer = await readBuffer(request);
      const document = await createKnowledgeDocument({ filename, contentType, buffer });
      sendJson(response, 201, { status: "succeeded", document });
    } catch (error) {
      const tooLarge = error?.message === "PAYLOAD_TOO_LARGE";
      sendJson(response, tooLarge ? 413 : knowledgeErrorStatus(error), {
        status: "failed",
        error: {
          code: tooLarge ? "PAYLOAD_TOO_LARGE" : error?.code || "KNOWLEDGE_UPLOAD_FAILED",
          message: tooLarge ? "PDF 文件不能超过 40MB" : error.message,
        },
      });
    }
    return;
  }

  const knowledgeRuleMatch = url.pathname.match(
    /^\/api\/knowledge\/documents\/([^/]+)\/rules\/([^/]+)$/,
  );
  if (knowledgeRuleMatch && request.method === "PATCH") {
    try {
      const documentId = knowledgeRuleMatch[1];
      const ruleKey = decodeURIComponent(knowledgeRuleMatch[2]);
      const payload = await readJson(request);
      sendJson(response, 200, {
        status: "succeeded",
        ...(await updateKnowledgeDraftRule(documentId, ruleKey, payload)),
      });
    } catch (error) {
      const tooLarge = error?.message === "PAYLOAD_TOO_LARGE";
      sendJson(response, tooLarge ? 413 : knowledgeErrorStatus(error), {
        status: "failed",
        error: {
          code: tooLarge ? "PAYLOAD_TOO_LARGE" : error?.code || "RULE_REVIEW_FAILED",
          message: tooLarge ? "规则复核内容不能超过 1MB" : error.message,
        },
      });
    }
    return;
  }

  const knowledgeMatch = url.pathname.match(
    /^\/api\/knowledge\/documents\/([^/]+)(?:\/(parse|file))?$/,
  );
  if (knowledgeMatch) {
    const documentId = knowledgeMatch[1];
    const action = knowledgeMatch[2] || "detail";
    try {
      if (request.method === "GET" && action === "detail") {
        sendJson(response, 200, {
          status: "succeeded",
          document: await getKnowledgeDocument(documentId, true),
        });
        return;
      }
      if (request.method === "POST" && action === "parse") {
        sendJson(response, 202, {
          status: "succeeded",
          document: await startKnowledgeDocumentParsing(documentId),
        });
        return;
      }
      if (request.method === "GET" && action === "file") {
        const file = await getKnowledgePdf(documentId);
        response.writeHead(200, {
          "Content-Type": "application/pdf",
          "Content-Length": file.size,
          "Content-Disposition": `inline; filename="${file.metadata.document_id}.pdf"`,
          "Cache-Control": "private, no-store",
        });
        file.stream.pipe(response);
        return;
      }
    } catch (error) {
      sendJson(response, knowledgeErrorStatus(error), {
        status: "failed",
        error: { code: error?.code || "KNOWLEDGE_OPERATION_FAILED", message: error.message },
      });
      return;
    }
  }

  if (request.method === "POST" && url.pathname === "/api/recognitions") {
    try {
      const payload = await readJson(request);
      const validationError = validateRecognitionRequest(payload);
      if (validationError) {
        sendJson(response, 422, {
          status: "failed",
          error: { code: "VALIDATION_ERROR", message: validationError },
        });
        return;
      }
      sendJson(response, 200, await createRecognition(payload));
    } catch (error) {
      const tooLarge = error instanceof Error && error.message === "PAYLOAD_TOO_LARGE";
      const modelError = [
        "MODEL_NOT_CONFIGURED",
        "MODEL_CALL_FAILED",
        "INVALID_MODEL_PROVIDER",
      ].includes(error?.code);
      sendJson(response, tooLarge ? 413 : modelError ? 502 : 400, {
        status: "failed",
        error: {
          code: tooLarge ? "PAYLOAD_TOO_LARGE" : modelError ? error.code : "INVALID_JSON",
          message: tooLarge
            ? "请求体不能超过 1MB"
            : modelError
              ? error.message
              : "请求体不是有效 JSON",
        },
      });
    }
    return;
  }

  if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/greenloan-demo.html")) {
    try {
      const fileStat = await stat(htmlPath);
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Length": fileStat.size,
        "Cache-Control": "no-store",
      });
      createReadStream(htmlPath).pipe(response);
    } catch {
      sendJson(response, 500, {
        status: "failed",
        error: { code: "DEMO_FILE_NOT_FOUND", message: "未找到演示页面" },
      });
    }
    return;
  }

  sendJson(response, 404, {
    status: "failed",
    error: { code: "NOT_FOUND", message: "接口不存在" },
  });
});

server.listen(port, host, () => {
  const recognition = getRecognitionHealth();
  console.log(`GreenLens backend listening on ${host}:${port}`);
  console.log(`Health check: /api/health`);
  console.log(`Recognition mode: ${recognition.mode}`);
  if (recognition.mode === "deepseek") {
    console.log(`Model: ${recognition.model}`);
    console.log(`API key configured: ${recognition.model_configured ? "yes" : "no"}`);
  }
});
