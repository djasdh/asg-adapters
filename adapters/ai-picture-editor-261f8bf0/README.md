# AI Picture Editor 适配器

## 上游与地址

- 上游：AI Picture Editor MCP，仓库 `qxm1501649328/aipictureeditor-mcp-server`，npm 包 `@aipictureeditor/mcp-server@0.1.0`。
- 远端地址：`https://aipictureeditor.net/api/mcp`，使用 Streamable HTTP，并要求 `Authorization: Bearer <API_KEY>`。
- 适配器 ID：`ai-picture-editor-261f8bf0`。
- 对象引用：`ai-picture-editor-261f8bf0@task=<task_id>`。示例 `ai-picture-editor-261f8bf0@task=abc123` 仅展示引用格式，`abc123` 不是真实任务 ID；实际 ID 应来自 AI Picture Editor 的任务记录或任务结果。

## 对象范围

仅声明 `task` 对象，通过上游只读工具 `get_task_status` 按 `task_id` 查询任务。适配器不生成任务，也不调用任何写操作。

上游 README 还列出 `generate_image`、`edit_image` 等写工具，但这些工具会创建计费任务，因此不绑定、不暴露。`list_models`、`get_account_credits` 也不属于已声明的可寻址业务对象，未绑定。

`image` 与 `music-track` 未实现：

- `image`：上游没有按图片 ID 或 URL 独立读取图片的已记录工具；图片结果只作为任务数据的一部分返回，因此不伪造独立引用。
- `music-track`：任务提供的上游资料中没有任何音乐或曲目相关工具。

## 部署与凭据

1. 准备 Node.js 22 或更高版本，以及 AI Picture Editor 的 API 密钥。密钥来自付费账户，可在 `https://aipictureeditor.net/settings/api-keys` 创建；管理员账户也可使用。密钥只显示一次。
2. 在网关运行环境中设置 `AIPICTUREEDITOR_API_KEY`。本仓库不包含、不记录任何实际凭据。
3. `gateway.yaml` 使用官方 npm 包的 stdio 启动方式，并通过 `env:AIPICTUREEDITOR_API_KEY` 注入密钥。选择 stdio 是为了让上游包按文档自行处理 `Bearer` 认证，同时固定包版本。
4. 上游说明：所有工具调用都需要 API 密钥；未带密钥时，任务读取会失败，适配器会尽量归类为 `OBJECT_AUTH_REQUIRED`。
5. 网关扩展键使用 `ai_picture_editor_261f8bf0`，因为网关要求键名仅含小写字母、数字、下划线且以字母开头；manifest 中的适配器 ID 保持 `ai-picture-editor-261f8bf0` 原样。

## 搜索与分页

上游没有可按关键词搜索任务或图片的已记录工具，因此不提供 `search` 引擎，也不声明 `provides`。`get_task_status` 不支持分页，本适配器不生成翻页链接。

## 未实测情况

当前环境没有可用的 AI Picture Editor API 密钥，未对真实上游进行调用验证。已实现的行为仅依据任务提供的 README 与包信息：

- `task_id` 的实际格式、长度和字符集未得到独立验证，适配器将任意不含空白字符的任务 ID 原样传给上游。
- `get_task_status` 的成功响应字段未完整给出，适配器原样返回上游对象，不假设状态枚举或图片字段名。
- 错误码归类依赖上游错误文本中的关键词（如鉴权失败、404 或未找到）；上游实际返回不同文案时，可能只得到普通读取错误。
- 未验证 Node.js 22 运行环境、npm 包安装过程，以及网关对 stdio 环境变量占位符的实际注入行为。
