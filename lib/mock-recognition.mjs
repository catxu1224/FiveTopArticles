const MOCK_MODEL = "greenlens-mock-recognizer-v1";
const RULE_VERSION = "2026.07-demo";

export function validateRecognitionRequest(payload) {
  if (!payload || typeof payload !== "object") {
    return "请求体必须是 JSON 对象";
  }
  if (!payload.business || typeof payload.business !== "object") {
    return "缺少 business 对象";
  }

  const requiredFields = [
    ["business_id", "业务编号"],
    ["enterprise_name", "企业名称"],
    ["industry", "投向行业"],
    ["loan_product", "贷款品种"],
    ["loan_amount_wan", "贷款金额"],
    ["loan_purpose", "贷款用途"],
  ];

  for (const [field, label] of requiredFields) {
    const value = payload.business[field];
    if (value === undefined || value === null || value === "") {
      return `缺少必填字段：${label}（business.${field}）`;
    }
  }

  return null;
}

export function createMockRecognition(payload) {
  const business = payload.business;
  const materials = Array.isArray(payload.materials) ? payload.materials : [];
  const hasMaterials = materials.length > 0;
  const requestId = `REC-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const evidence = [
    {
      evidence_id: "E-001",
      source_type: "business_field",
      source_name: "贷款用途",
      source_reference: "business.loan_purpose",
      excerpt: String(business.loan_purpose).slice(0, 160),
      matched_rule_code: "A.03.02",
      relevance: 0.92,
    },
  ];

  if (hasMaterials) {
    evidence.push({
      evidence_id: "E-002",
      source_type: "material_metadata",
      source_name: materials[0].name || "佐证材料",
      source_reference: "materials[0]",
      excerpt: "模拟接口仅接收材料元数据；接入真实模型后应替换为 OCR 或文档解析所得的原文片段。",
      matched_rule_code: "A.03.02",
      relevance: 0.86,
    });
  }

  return {
    request_id: requestId,
    business_id: String(business.business_id),
    status: "succeeded",
    mode: "mock",
    model: {
      provider: "mock",
      name: MOCK_MODEL,
      replaceable_adapter: "callRecognitionModel()",
    },
    knowledge_base: {
      rule_version: RULE_VERSION,
      matched_rule_codes: ["A.03.02"],
    },
    result: {
      green_candidate: true,
      green_flag_suggestion: "是",
      green_industry_code: "A.03.02",
      green_industry_category: "节能技术改造",
      green_financing_ratio: 60,
      annual_carbon_reduction_tco2e: 7680,
      confidence: hasMaterials ? "high" : "medium",
      confidence_score: hasMaterials ? 0.91 : 0.67,
      based_on_uploaded_materials: hasMaterials,
      requires_manual_review: true,
      conclusion: hasMaterials
        ? "业务用途与样例规则条款存在较强匹配，建议作为绿色贷款候选进入人工复核。"
        : "仅根据业务基础信息形成初步候选结论；因缺少佐证材料，结果可靠性有限。",
      evidence,
      warnings: hasMaterials
        ? ["当前为固定 JSON 的模拟结果，不能作为正式业务结论。"]
        : [
            "未上传佐证材料，无法核验资金实际投向。",
            "当前为固定 JSON 的模拟结果，不能作为正式业务结论。",
          ],
    },
    audit: {
      generated_at: new Date().toISOString(),
      processing_ms: 180,
      prompt_version: "recognition-prompt-v1-demo",
      human_confirmation_required: true,
    },
  };
}

