# GreenLens 模拟后端

本后端用于把静态演示页中的“AI 识别”按钮改造成真实 HTTP 调用链。它不调用外部模型，也不保存业务数据。

## 本地使用

双击 `启动GreenLens演示.cmd`。启动器会运行本地服务并打开：

- 平台页面：`http://127.0.0.1:4178`
- 健康检查：`GET http://127.0.0.1:4178/api/health`
- 认定接口：`POST http://127.0.0.1:4178/api/recognitions`

## 请求主体

```json
{
  "business": {
    "business_id": "LN2026000001",
    "enterprise_name": "某样例企业有限公司",
    "industry": "节能环保设备制造",
    "loan_product": "项目贷款",
    "loan_amount_wan": 5000,
    "loan_purpose": "购置节能生产设备"
  },
  "materials": [
    {
      "material_id": "MAT000001",
      "name": "项目可研报告（模拟）.pdf",
      "size_bytes": 524288
    }
  ]
}
```

## 替换真实模型

固定响应生成器位于 `lib/mock-recognition.mjs`。接入真实模型时保留现有 JSON 响应字段，把 `createMockRecognition()` 内部的固定结果替换成模型适配器即可。

生产环境必须做到：API Key 仅保存在服务端；上传材料先经过病毒扫描、OCR/文档解析和必要脱敏；模型结果只保存为临时建议；正式结论仍由人工确认后提交。

## 调用 DeepSeek

1. 将 `.env.example` 复制为 `.env.local`。
2. 在 `.env.local` 中设置：

```env
MODEL_PROVIDER=deepseek
DEEPSEEK_API_KEY=请替换为本机真实Key
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-v4-pro
```

3. 关闭并重新双击 `启动GreenLens演示.cmd`。
4. 打开 `http://127.0.0.1:4178/api/health`，确认 `mode` 为 `deepseek` 且 `model_configured` 为 `true`。

后端会优先使用已安装的 `openai` SDK；如本机未安装该依赖，则自动使用 Node.js 原生 `fetch` 调用同一个 OpenAI 兼容接口。两种方式的请求字段和返回契约一致。

当前网页只向后端提交上传文件的名称、大小等元数据，并未上传或解析文件正文。因此模型结果会明确提示“未核验文件正文”。接入真实文件存储、OCR 和文档解析后，可通过材料对象的 `extracted_text` 字段把解析文本传入认定模型。

## 规则知识库 PDF 解析

规则知识库已支持本地真实 PDF 上传和解析：

- `POST /api/knowledge/documents`：上传 PDF 原始字节；
- `GET /api/knowledge/documents`：查看本机已保存的规则文件；
- `POST /api/knowledge/documents/{document_id}/parse`：逐页解析文字和表格；
- `GET /api/knowledge/documents/{document_id}`：读取解析统计、页面文本和规则草稿；
- `GET /api/knowledge/documents/{document_id}/file`：查看保存的原始 PDF。

本地文件保存在 `data/knowledge/`，该目录不会提交到代码仓库。解析结果包括页数、表格数量、目录分类、行业代码映射、规则数据行、原始表格文本和来源页码。

当前解析器适用于自带文字层和表格线的 PDF。对于图片扫描页，系统会将其列入“需要 OCR 页面”，不会伪造解析结果。规则草稿仍需人工复核；DeepSeek 语义增强、材料要求推导和正式规则发布属于后续阶段。
