# Zeabur 部署说明

本项目使用 Zeabur 持久卷保存规则元数据、PDF 原件和解析结果。镜像首次启动时，如果持久卷为空，会自动把 `seed/knowledge` 中的现有规则库导入 `/data/knowledge`。

## 部署设置

1. 在 Zeabur 中连接 GitHub 仓库 `catxu1224/FiveTopArticals`。
2. Zeabur 会自动识别仓库根目录的 `Dockerfile`。
3. 在应用服务的 **Volumes** 页面创建持久卷：
   - Volume ID：`greenlens-data`
   - Mount Directory：`/data`
4. 在应用服务的 **Variables** 页面设置：

```env
MODEL_PROVIDER=deepseek
DEEPSEEK_API_KEY=你的 DeepSeek API Key
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-v4-pro
KNOWLEDGE_DATA_DIR=/data/knowledge
```

`PORT` 由 Zeabur 自动注入，不需要手工设置。

## 首次导入

挂载空持久卷后重新部署。服务首次收到规则库请求时，会自动把随镜像发布的种子数据复制到持久卷。之后重新部署不会覆盖已存在的数据。

可通过以下接口核对：

- `/api/health`
- `/api/knowledge/documents`

规则库应显示 1 份 PDF 和 1058 条解析规则。

## 注意

- 不要删除或更换 `/data` 持久卷，否则规则库数据会丢失。
- 新上传的 PDF、解析结果和人工复核修改都会保存在持久卷中。
- 如需清空并重新导入，请先备份 `/data/knowledge`。
