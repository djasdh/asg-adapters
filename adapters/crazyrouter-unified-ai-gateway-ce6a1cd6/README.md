# Crazyrouter Unified AI Gateway 适配器

## 上游与地址

- 上游：Crazyrouter Unified AI Gateway（MCP 服务名 `com.crazyrouter/mcp-server`，仓库 `xujfcn/crazyrouter-mcp`，版本 2.0.1，revision `2940592ea84d75ae80237bccc02e38a454949e8b`）。
- 远端地址：`https://api.crazyrouter.com/v1/mcp`（国际默认，见仓库 2.0.1 README）。东亚可改为 `https://cn.crazyrouter.com/v1/mcp`。
- 注意：注册表元数据列出的远端地址是 `https://crazyrouter.com/v1/mcp`；仓库 README 明确指定默认地址为 `https://api.crazyrouter.com/v1/mcp`。本适配器按仓库 2.0.1 文档采用后者，二者是否完全等价未实测。

## 部署

`gateway.yaml` 只绑定上游只读工具 `list_models`，通过 Streamable HTTP 访问远端 MCP，超时 30 秒。扩展键与 `adapterId` 一致：`crazyrouter-unified-ai-gateway-ce6a1cd6`。适配器只通过 `ctx.mcp.call` 调用 `list_models`，不调用任何生成、聊天、计费或任务提交工具。

## 凭据要求

- 必须提供有效的 Crazyrouter API Key。上游没有浏览器登录或 OAuth 流程。
- `gateway.yaml` 中 `Authorization` 头使用 `env:CRAZYROUTER_API_KEY` 占位。环境变量 `CRAZYROUTER_API_KEY` 的值需为完整的授权头内容，格式为 `Bearer sk-...`；不要把真实 Key 写入配置、代码或仓库。
- 上游文档说明 `X-API-Key: sk-...` 也可替代 `Authorization`，但本配置采用注册表声明的 `Authorization` 方式。
- 每个账户每 60 秒最多 300 个 MCP 请求，超出返回 HTTP 429；本适配器不自动重试。若 Key 限制模型，`list_models` 可能只返回该 Key 可访问的模型。
- 未提供凭据时无法成功读取，适配器会将未授权错误映射为 `OBJECT_AUTH_REQUIRED`。

## 对象与能力

- 对象类型 `model`：Crazyrouter 可访问的模型目录条目。引用格式 `crazyrouter-unified-ai-gateway-ce6a1cd6@model=<模型ID>`，示例：`crazyrouter-unified-ai-gateway-ce6a1cd6@model=gpt-4o-mini`。模型 ID 在引用中按 URL 编码保存。
- `resolve` 直接以已知模型 ID 冷启动查询：先用 `list_models` 的 `query` 参数检索，若未精确命中再按 `offset`/`limit` 全量分页扫描目录。返回的 `data` 为 `{ id }`，与上游文档“模型列表返回模型 ID 字符串”一致，不伪造额外字段。
- 搜索能力 `gateway.search:crazyrouter-unified-ai-gateway-ce6a1cd6`：把关键词传给 `list_models` 的 `query`，数量受 `recallLimit` 控制并限制在 1–100，返回 `model=<编码后的模型ID>` 引用及单行文本。

## 未实现与未实测

- 未暴露 `image`、`video` 对象：`generate_image`、`generate_video` 是提交付费异步任务的写操作，违反只读约束；任务结果读取工具 `check_job`、`check_jobs` 的参数 Schema 未在材料中给出，因此没有猜测参数去暴露图片或视频任务。
- 未暴露 `get_model_pricing`、`get_balance`、`chat`、`embed_text`、`text_to_speech`、`web_search`、`web_fetch`：材料未提供完整参数 Schema，或结果不是本适配器的业务对象。
- 未使用真实 API Key 联网实测。`list_models` 的 `structuredContent` 确切字段名未在节选中给出；适配器按文档描述兼容解析数组字段 `models`、`items`、`data`、`results`，并读取 `next_offset` 与 `total` 分页。若实际上游结构不同，需要按真实响应调整。
- `list_models` 的 `query` 是否总能精确命中模型 ID 未实测，因此精确未命中时会回退到全量分页扫描；认证失败、429 限流和分页边界均未做在线验证。
- 搜索结果数量取决于上游返回；没有结果时返回空数组且仍为成功。
