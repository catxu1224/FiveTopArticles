import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  access,
  cp,
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(
  process.env.KNOWLEDGE_DATA_DIR || path.join(projectDir, "data", "knowledge"),
);
const seedDataDir = path.join(projectDir, "seed", "knowledge");
const fileDir = path.join(dataDir, "files");
const metadataDir = path.join(dataDir, "metadata");
const extractionDir = path.join(dataDir, "extractions");
const parserScript = path.join(projectDir, "scripts", "parse_rule_pdf.py");
const documentIdPattern = /^KBDOC-[A-F0-9]{12}-[A-F0-9]{8}$/;
const activeParseJobs = new Map();
const reviewStatuses = new Set(["待人工复核", "已修改待确认", "已复核"]);

async function ensureDirectories() {
  await Promise.all([
    mkdir(fileDir, { recursive: true }),
    mkdir(metadataDir, { recursive: true }),
    mkdir(extractionDir, { recursive: true }),
  ]);
  const existingMetadata = (await readdir(metadataDir)).filter((name) => name.endsWith(".json"));
  if (existingMetadata.length === 0) {
    try {
      await access(seedDataDir);
      await cp(seedDataDir, dataDir, { recursive: true, force: false });
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
}

function metadataPath(documentId) {
  return path.join(metadataDir, `${documentId}.json`);
}

function extractionPath(documentId) {
  return path.join(extractionDir, `${documentId}.json`);
}

function progressPath(documentId) {
  return path.join(extractionDir, `${documentId}.progress.json`);
}

function pdfPath(documentId) {
  return path.join(fileDir, `${documentId}.pdf`);
}

function assertDocumentId(documentId) {
  if (!documentIdPattern.test(documentId)) {
    const error = new Error("知识库文档编号无效");
    error.code = "INVALID_DOCUMENT_ID";
    throw error;
  }
}

async function writeJsonAtomic(targetPath, value) {
  const temporaryPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporaryPath, JSON.stringify(value, null, 2), "utf8");
  await rename(temporaryPath, targetPath);
}

async function saveMetadata(metadata) {
  await ensureDirectories();
  await writeJsonAtomic(metadataPath(metadata.document_id), metadata);
  return metadata;
}

export async function getKnowledgeDocument(documentId, includeExtraction = false) {
  assertDocumentId(documentId);
  try {
    const metadata = JSON.parse(await readFile(metadataPath(documentId), "utf8"));
    if (includeExtraction && metadata.parsing_status === "processing") {
      try {
        const progress = JSON.parse(await readFile(progressPath(documentId), "utf8"));
        return { ...metadata, progress };
      } catch {
        return {
          ...metadata,
          progress: {
            status: "processing",
            processed_pages: 0,
            total_pages: 0,
            percent: 0,
            tables_detected: 0,
            draft_rules_detected: 0,
            message: "解析任务正在启动",
          },
        };
      }
    }
    if (!includeExtraction || metadata.parsing_status !== "completed") return metadata;
    const extraction = JSON.parse(await readFile(extractionPath(documentId), "utf8"));
    return { ...metadata, extraction };
  } catch (error) {
    if (error?.code === "ENOENT") {
      const notFound = new Error("未找到该知识库文档");
      notFound.code = "DOCUMENT_NOT_FOUND";
      throw notFound;
    }
    throw error;
  }
}

export async function listKnowledgeDocuments() {
  await ensureDirectories();
  const filenames = (await readdir(metadataDir))
    .filter((name) => name.endsWith(".json"));
  const records = [];
  for (const filename of filenames) {
    try {
      records.push(JSON.parse(await readFile(path.join(metadataDir, filename), "utf8")));
    } catch {
      // Ignore a partially written or manually damaged metadata record.
    }
  }
  return records.sort((a, b) => String(b.uploaded_at).localeCompare(String(a.uploaded_at)));
}

function cleanText(value, maxLength = 20_000) {
  return String(value ?? "").trim().slice(0, maxLength);
}

function cleanTextList(value, maxItems = 100) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => cleanText(item, 500))
    .filter(Boolean)
    .slice(0, maxItems);
}

function buildReviewSummary(rules) {
  const summary = {
    total: rules.length,
    pending: 0,
    modified: 0,
    reviewed: 0,
  };
  for (const rule of rules) {
    if (rule.review_status === "已复核") summary.reviewed += 1;
    else if (rule.review_status === "已修改待确认") summary.modified += 1;
    else summary.pending += 1;
  }
  return summary;
}

export async function updateKnowledgeDraftRule(documentId, ruleKey, patch = {}) {
  assertDocumentId(documentId);
  const metadata = await getKnowledgeDocument(documentId);
  if (metadata.parsing_status !== "completed") {
    const error = new Error("文档尚未完成解析，暂不能复核规则");
    error.code = "DOCUMENT_NOT_READY";
    throw error;
  }

  const targetPath = extractionPath(documentId);
  const extraction = JSON.parse(await readFile(targetPath, "utf8"));
  const rules = Array.isArray(extraction.draft_rules) ? extraction.draft_rules : [];
  const ruleIndex = rules.findIndex((rule) => rule.rule_key === ruleKey);
  if (ruleIndex < 0) {
    const error = new Error("未找到需要复核的规则草稿");
    error.code = "RULE_NOT_FOUND";
    throw error;
  }

  const currentRule = rules[ruleIndex];
  const nextRule = {
    ...currentRule,
    rule_code: cleanText(patch.rule_code ?? currentRule.rule_code, 100),
    rule_name: cleanText(patch.rule_name ?? currentRule.rule_name, 500),
    category_path: patch.category_path === undefined
      ? currentRule.category_path
      : cleanTextList(patch.category_path),
    industry_codes: patch.industry_codes === undefined
      ? currentRule.industry_codes
      : cleanTextList(patch.industry_codes),
    industry_names: patch.industry_names === undefined
      ? currentRule.industry_names
      : cleanTextList(patch.industry_names),
    applicable_conditions: cleanText(
      patch.applicable_conditions ?? currentRule.applicable_conditions,
    ),
    remarks: cleanText(patch.remarks ?? currentRule.remarks),
    referenced_standards: patch.referenced_standards === undefined
      ? currentRule.referenced_standards
      : cleanTextList(patch.referenced_standards),
    required_materials: patch.required_materials === undefined
      ? currentRule.required_materials
      : cleanTextList(patch.required_materials),
    exclusions: cleanText(patch.exclusions ?? currentRule.exclusions),
    greenhouse_gas_reduction_contribution:
      patch.greenhouse_gas_reduction_contribution === undefined
        ? Boolean(currentRule.greenhouse_gas_reduction_contribution)
        : Boolean(patch.greenhouse_gas_reduction_contribution),
  };

  const requestedStatus = cleanText(patch.review_status, 30);
  nextRule.review_status = reviewStatuses.has(requestedStatus)
    ? requestedStatus
    : "已修改待确认";
  const now = new Date().toISOString();
  nextRule.review_note = cleanText(patch.review_note, 2_000);
  nextRule.modified_at = now;
  nextRule.modified_by = "当前管理员";
  if (nextRule.review_status === "已复核") {
    nextRule.reviewed_at = now;
    nextRule.reviewed_by = "当前管理员";
  } else {
    delete nextRule.reviewed_at;
    delete nextRule.reviewed_by;
  }

  rules[ruleIndex] = nextRule;
  const reviewSummary = buildReviewSummary(rules);
  extraction.draft_rules = rules;
  extraction.review_summary = reviewSummary;
  extraction.updated_at = now;
  await writeJsonAtomic(targetPath, extraction);

  const nextMetadata = {
    ...metadata,
    status: reviewSummary.reviewed === reviewSummary.total ? "已复核" : "复核中",
    review_summary: reviewSummary,
    updated_at: now,
  };
  await saveMetadata(nextMetadata);
  return {
    document: nextMetadata,
    rule: nextRule,
    review_summary: reviewSummary,
  };
}

export async function createKnowledgeDocument({ filename, contentType, buffer }) {
  await ensureDirectories();
  if (!Buffer.isBuffer(buffer) || buffer.length < 5 || buffer.subarray(0, 5).toString() !== "%PDF-") {
    const error = new Error("文件不是有效的 PDF");
    error.code = "INVALID_PDF";
    throw error;
  }

  const sha256 = createHash("sha256").update(buffer).digest("hex");
  const documentId = `KBDOC-${sha256.slice(0, 12).toUpperCase()}-${randomUUID().slice(0, 8).toUpperCase()}`;
  const safeFilename = path.basename(String(filename || "未命名规则文件.pdf")).slice(0, 240);
  const uploadedAt = new Date().toISOString();

  await writeFile(pdfPath(documentId), buffer);
  const metadata = {
    document_id: documentId,
    name: safeFilename,
    content_type: contentType || "application/pdf",
    size_bytes: buffer.length,
    sha256,
    source: "本次上传",
    document_type: "待识别",
    version: "解析草稿",
    status: "待解析",
    parsing_status: "pending",
    uploaded_at: uploadedAt,
    parsed_at: null,
    parse_summary: null,
    parser: null,
    error: null,
  };
  await saveMetadata(metadata);
  return metadata;
}

async function resolvePythonExecutable() {
  const candidates = [
    process.env.GREENLENS_PYTHON,
    path.join(
      os.homedir(),
      ".cache",
      "codex-runtimes",
      "codex-primary-runtime",
      "dependencies",
      "python",
      "python.exe",
    ),
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Continue to the next candidate.
    }
  }
  return process.platform === "win32" ? "python.exe" : "python3";
}

async function runParser(inputPath, outputPath, parserProgressPath) {
  const python = await resolvePythonExecutable();
  await access(parserScript);

  return new Promise((resolve, reject) => {
    const child = spawn(python, [parserScript, inputPath, outputPath, parserProgressPath], {
      cwd: projectDir,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timeout = setTimeout(() => {
      child.kill();
      const error = new Error("PDF 解析超过 180 秒，任务已终止");
      error.code = "PARSER_TIMEOUT";
      reject(error);
    }, 180_000);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (cause) => {
      clearTimeout(timeout);
      const error = new Error(`无法启动 PDF 解析器：${cause.message}`);
      error.code = "PARSER_UNAVAILABLE";
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timeout);
      if (code === 0) {
        resolve(stdout.trim());
        return;
      }
      const error = new Error(stderr.trim() || stdout.trim() || `PDF 解析器退出码：${code}`);
      error.code = "PARSER_FAILED";
      reject(error);
    });
  });
}

async function executeKnowledgeParsing(documentId, processing) {
  try {
    await runParser(
      pdfPath(documentId),
      extractionPath(documentId),
      progressPath(documentId),
    );
    const extraction = JSON.parse(await readFile(extractionPath(documentId), "utf8"));
    const completed = {
      ...processing,
      document_type: extraction.document_type || "监管规则目录",
      version: extraction.detected_version || "解析草稿",
      status: "待复核",
      parsing_status: "completed",
      parsed_at: new Date().toISOString(),
      parse_summary: extraction.summary,
      parser: extraction.parser,
      error: null,
    };
    await saveMetadata(completed);
    return { ...completed, extraction };
  } catch (error) {
    await writeJsonAtomic(progressPath(documentId), {
      status: "failed",
      processed_pages: 0,
      total_pages: 0,
      percent: 0,
      tables_detected: 0,
      draft_rules_detected: 0,
      message: error?.message || "PDF 解析失败",
      updated_at: Date.now() / 1000,
    });
    await saveMetadata({
      ...processing,
      status: "解析失败",
      parsing_status: "failed",
      error: error?.message || "PDF 解析失败",
    });
    throw error;
  }
}

export async function startKnowledgeDocumentParsing(documentId) {
  const metadata = await getKnowledgeDocument(documentId);
  if (activeParseJobs.has(documentId)) {
    return getKnowledgeDocument(documentId, true);
  }

  const processing = {
    ...metadata,
    status: "解析中",
    parsing_status: "processing",
    parsed_at: null,
    error: null,
  };
  await saveMetadata(processing);
  await writeJsonAtomic(progressPath(documentId), {
    status: "processing",
    processed_pages: 0,
    total_pages: 0,
    percent: 0,
    tables_detected: 0,
    draft_rules_detected: 0,
    message: "解析任务正在启动",
    updated_at: Date.now() / 1000,
  });

  const job = executeKnowledgeParsing(documentId, processing)
    .catch(() => getKnowledgeDocument(documentId, true))
    .finally(() => activeParseJobs.delete(documentId));
  activeParseJobs.set(documentId, job);
  return { ...processing, progress: JSON.parse(await readFile(progressPath(documentId), "utf8")) };
}

export async function parseKnowledgeDocument(documentId) {
  await startKnowledgeDocumentParsing(documentId);
  const job = activeParseJobs.get(documentId);
  return job ? job : getKnowledgeDocument(documentId, true);
}

export async function getKnowledgePdf(documentId) {
  assertDocumentId(documentId);
  const metadata = await getKnowledgeDocument(documentId);
  const targetPath = pdfPath(documentId);
  const fileStat = await stat(targetPath);
  return {
    metadata,
    stream: createReadStream(targetPath),
    size: fileStat.size,
  };
}
