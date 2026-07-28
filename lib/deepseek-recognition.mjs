const DEFAULT_BASE_URL = "https://api.deepseek.com";
const DEFAULT_MODEL = "deepseek-v4-pro";
const RULE_VERSION = "2026.07-demo";
const PROMPT_VERSION = "recognition-prompt-v2-deepseek";

const SYSTEM_PROMPT = `你是银行绿色贷款辅助认定 Agent。你的输出仅供客户经理人工复核，不能替代正式业务审批。

请根据用户提供的对公贷款基础信息、材料元数据或材料解析文本，给出审慎的绿色贷款候选认定建议。
当前演示环境尚未接入正式监管规则全文；不得虚构已经核验过的材料内容或不存在的规则条款。
如果证据不足，应降低置信度，并明确列出需要补充的材料。

你必须只输出一个合法的 json 对象，不要输出 Markdown、解释性前后缀或代码围栏。json 结构如下：
{
  "green_candidate": true,
  "green_flag_suggestion": "是",
  "green_industry_code": "A.03.02",
  "green_industry_category": "节能技术改造",
  "green_financing_ratio": 60,
  "annual_carbon_reduction_tco2e": null,
  "confidence": "medium",
  "confidence_score": 0.65,
  "conclusion": "简明、审慎的分析结论",
  "evidence": [
    {
      "source_type": "business_field",
      "source_name": "贷款用途",
      "source_reference": "business.loan_purpose",
      "excerpt": "用于判断的原始字段或材料文本片段",
      "matched_rule_code": "待规则库核验",
      "relevance": 0.8
    }
  ],
  "warnings": ["需要人工复核的风险或缺失材料"]
}

字段约束：
1. green_flag_suggestion 只能是“是”“否”或“待人工复核”。
2. confidence 只能是 high、medium 或 low；confidence_score 必须为 0 到 1 的数字。
3. green_financing_ratio 必须为 0 到 100 的数字；无法判断时填 0。
4. annual_carbon_reduction_tco2e 无法可靠计算时必须填 null，不能猜测。
5. evidence 只能引用输入中实际存在的字段或材料解析文本。
6. 未提供材料正文时，必须在 warnings 中说明“仅收到材料元数据，未核验文件正文”。
7. 当前未接入正式规则全文，matched_rule_code 无法确定时填写“待规则库核验”。`;

function clamp(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

function cleanText(value, maxLength = 500) {
  return String(value ?? "").trim().slice(0, maxLength);
}

function normalizeEvidence(items, business) {
  const fallback = [{
    source_type: "business_field",
    source_name: "贷款用途",
    source_reference: "business.loan_purpose",
    excerpt: cleanText(business.loan_purpose, 200),
    matched_rule_code: "待规则库核验",
    relevance: 0.5,
  }];

  if (!Array.isArray(items) || items.length === 0) return fallback;

  return items.slice(0, 8).map((item, index) => ({
    evidence_id: `E-${String(index + 1).padStart(3, "0")}`,
    source_type: cleanText(item?.source_type, 40) || "business_field",
    source_name: cleanText(item?.source_name, 80) || "业务信息",
    source_reference: cleanText(item?.source_reference, 120) || "business",
    excerpt: cleanText(item?.excerpt, 300),
    matched_rule_code: cleanText(item?.matched_rule_code, 80) || "待规则库核验",
    relevance: clamp(item?.relevance, 0, 1, 0.5),
  }));
}

function parseJsonContent(content) {
  const text = String(content ?? "").trim();
  if (!text) throw new Error("EMPTY_MODEL_RESPONSE");

  const withoutFence = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  try {
    return JSON.parse(withoutFence);
  } catch {
    throw new Error("INVALID_MODEL_JSON");
  }
}

function buildModelInput(payload) {
  const materials = Array.isArray(payload.materials) ? payload.materials : [];
  return {
    task: "green_loan_candidate_recognition",
    knowledge_base_status: "demo_rule_metadata_only",
    business: payload.business,
    materials: materials.map((material) => ({
      material_id: cleanText(material?.material_id, 80),
      name: cleanText(material?.name, 200),
      size_bytes: Number(material?.size_bytes) || null,
      extracted_text: cleanText(material?.extracted_text, 12000) || null,
    })),
    context: payload.context ?? {},
  };
}

function normalizeResult(modelResult, payload, elapsedMs) {
  const business = payload.business;
  const materials = Array.isArray(payload.materials) ? payload.materials : [];
  const hasMaterialText = materials.some((item) => cleanText(item?.extracted_text).length > 0);
  const warnings = Array.isArray(modelResult?.warnings)
    ? modelResult.warnings.map((item) => cleanText(item, 300)).filter(Boolean)
    : [];

  if (materials.length > 0 && !hasMaterialText) {
    warnings.unshift("仅收到材料元数据，未核验文件正文。");
  } else if (materials.length === 0) {
    warnings.unshift("未上传佐证材料，本次建议主要基于业务基础信息。");
  }
  warnings.push("当前演示环境尚未接入正式监管规则全文，分类代码须由人工结合规则库复核。");

  const suggestion = ["是", "否", "待人工复核"].includes(modelResult?.green_flag_suggestion)
    ? modelResult.green_flag_suggestion
    : "待人工复核";
  const confidence = ["high", "medium", "low"].includes(modelResult?.confidence)
    ? modelResult.confidence
    : "low";
  const matchedCodes = normalizeEvidence(modelResult?.evidence, business)
    .map((item) => item.matched_rule_code)
    .filter(Boolean);

  return {
    request_id: `REC-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    business_id: String(business.business_id),
    status: "succeeded",
    mode: "deepseek",
    model: {
      provider: "deepseek",
      name: process.env.DEEPSEEK_MODEL || DEFAULT_MODEL,
      replaceable_adapter: "callDeepSeekRecognition()",
    },
    knowledge_base: {
      rule_version: RULE_VERSION,
      matched_rule_codes: [...new Set(matchedCodes)],
    },
    result: {
      green_candidate: Boolean(modelResult?.green_candidate),
      green_flag_suggestion: suggestion,
      green_industry_code: cleanText(modelResult?.green_industry_code, 80) || "待规则库核验",
      green_industry_category: cleanText(modelResult?.green_industry_category, 120) || "待人工复核",
      green_financing_ratio: clamp(modelResult?.green_financing_ratio, 0, 100, 0),
      annual_carbon_reduction_tco2e: modelResult?.annual_carbon_reduction_tco2e == null
        ? null
        : clamp(modelResult.annual_carbon_reduction_tco2e, 0, Number.MAX_SAFE_INTEGER, null),
      confidence,
      confidence_score: clamp(modelResult?.confidence_score, 0, 1, 0.3),
      based_on_uploaded_materials: hasMaterialText,
      requires_manual_review: true,
      conclusion: cleanText(modelResult?.conclusion, 1000) || "模型未返回有效结论，请人工复核。",
      evidence: normalizeEvidence(modelResult?.evidence, business),
      warnings: [...new Set(warnings)],
    },
    audit: {
      generated_at: new Date().toISOString(),
      processing_ms: elapsedMs,
      prompt_version: PROMPT_VERSION,
      human_confirmation_required: true,
    },
  };
}

export function isDeepSeekConfigured() {
  return Boolean(process.env.DEEPSEEK_API_KEY?.trim());
}

async function createCompletion(requestBody) {
  try {
    const sdkPackage = "openai";
    const { default: OpenAI } = await import(sdkPackage);
    const client = new OpenAI({
      baseURL: process.env.DEEPSEEK_BASE_URL || DEFAULT_BASE_URL,
      apiKey: process.env.DEEPSEEK_API_KEY,
      timeout: 60_000,
      maxRetries: 1,
    });
    return await client.chat.completions.create(requestBody);
  } catch (error) {
    const sdkUnavailable = error?.code === "ERR_MODULE_NOT_FOUND"
      || String(error?.message || "").includes("Cannot find package 'openai'");
    if (!sdkUnavailable) throw error;
  }

  const baseUrl = (process.env.DEEPSEEK_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`,
    },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(60_000),
  });

  const responseText = await response.text();
  let responseBody;
  try {
    responseBody = JSON.parse(responseText);
  } catch {
    responseBody = null;
  }

  if (!response.ok) {
    const message = responseBody?.error?.message
      || `DeepSeek API 返回 HTTP ${response.status}`;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  if (!responseBody) throw new Error("DeepSeek API 未返回有效 JSON");
  return responseBody;
}

export async function callDeepSeekRecognition(payload) {
  if (!isDeepSeekConfigured()) {
    const error = new Error("未配置 DEEPSEEK_API_KEY，请在项目的 .env.local 中设置后重启服务。");
    error.code = "MODEL_NOT_CONFIGURED";
    throw error;
  }

  const startedAt = Date.now();
  let lastError;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const completion = await createCompletion({
        model: process.env.DEEPSEEK_MODEL || DEFAULT_MODEL,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: JSON.stringify(buildModelInput(payload)) },
        ],
        thinking: { type: "enabled" },
        reasoning_effort: "high",
        response_format: { type: "json_object" },
        max_tokens: 3000,
        stream: false,
      });

      const modelResult = parseJsonContent(completion.choices?.[0]?.message?.content);
      return normalizeResult(modelResult, payload, Date.now() - startedAt);
    } catch (error) {
      lastError = error;
      const retryable = ["EMPTY_MODEL_RESPONSE", "INVALID_MODEL_JSON"].includes(error?.message);
      if (!retryable || attempt === 1) break;
    }
  }

  if (lastError?.code === "MODEL_NOT_CONFIGURED") {
    throw lastError;
  }

  const error = new Error(lastError?.message || "DeepSeek 模型调用失败");
  error.code = "MODEL_CALL_FAILED";
  throw error;
}
