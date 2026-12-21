# SIG.AI Ocean 适配器（sig-ai-ocean-407c8143）

## 上游与地址

- 上游：SIG.AI Ocean，仓库 `sigaihealth/marinemodels`，证据修订 `431e4ff26270940e2e137188e81f9f52fe00e6ef`。
- MCP 服务：`https://ocean.sig.ai/api/mcp`，Streamable HTTP 远端服务。
- 说明：官方 MCP Registry 名称为 `io.github.sigaihealth/ocean`，平台身份与适配器身份分开；本适配器 ID 固定为 `sig-ai-ocean-407c8143`。

## 提供的业务对象

- `dataset`：引用格式 `sig-ai-ocean-407c8143@dataset=<id>`，示例 `sig-ai-ocean-407c8143@dataset=IFCB`。通过上游只读工具 `search_sources` 检索，并以返回记录的标识字段精确匹配。
- `model`：引用格式 `sig-ai-ocean-407c8143@model=<id>`，示例 `sig-ai-ocean-407c8143@model=GLONET`。通过上游只读工具 `search_models` 检索，并以返回记录的标识字段精确匹配。

已知完整 ref 可冷启动读取：解析器只使用当前 ref 中的类型和 ID 调用上游，不依赖之前的搜索、工具列表或会话。

同时提供通用搜索入口 `gateway.search:sig-ai-ocean-407c8143`，分别搜索数据源目录与模型目录，结果引用由上游记录标识生成。上游工具错误会按失败处理，不会伪装成业务对象。

## 部署

使用配套 `gateway.yaml` 片段，将上游原生工具分别绑定为独立 MCP 实例，并加入该扩展的 `mcp_sources`。适配器入口为单文件 ESM `index.mjs`，无需额外依赖。上游响应优先读取 `structuredContent`，否则解析文本 JSON。

## 凭据要求

上游文档声明公共服务器无需账号或 API Key，本适配器未配置任何认证头或凭据。浏览器脚本访问须来自 Ocean 站点；原生 MCP 客户端可直接连接。若未来上游要求认证，应通过网关的 `env:NAME` 注入，不在配置中保存实际凭据。

## 未实测情况

该交付基于固定任务节选与公开文档，未在真实网络环境中实测。节选未给出 `search_sources`、`search_models` 的完整响应 Schema：实现按常见目录包装键（如 `results`、`items`、`records`、`sources`、`datasets`、`models`、`data`）查找记录数组，并按 `id`、`slug`、`key`、`uid`、`identifier`、`source_id`、`dataset_id`、`model_id`、`name`、`title` 顺序提取标识。若上游实际字段不同，冷启动解析与搜索结果引用可能需要相应调整。两个示例 ID 采用文档中出现的示例查询词，仅证明格式可用，不保证上游目录中存在完全同名的记录。分页、写操作、鉴权流程以及节选未列出响应细节的其他工具均未接入。
