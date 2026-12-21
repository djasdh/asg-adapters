# Brave Search 适配器

## 上游

- 上游仓库：`brave/brave-search-mcp-server`（revision `11c2711b32429dc0e867edc9ba8de34ebd857f78`）
- 上游 MCP 包：`@brave/brave-search-mcp-server`，版本 `2.2.0`
- 使用的原生工具：`brave_web_search`
- 上游只通过 `ctx.mcp.call` 调用，不直接访问 Brave HTTP API。

## 地址与对象

- 适配器 ID：`brave-search`
- 对象类型：`web-page`
- 地址格式：`brave-search@web-page=<encodeURIComponent(网页URL)>`
- 示例：`brave-search@web-page=https%3A%2F%2Fbrave.com`

`web-page` 表示 Brave 网页搜索结果中的单个网页条目。解析地址时会解码 URL，校验其为 http/https，然后调用上游 `brave_web_search`（查询文本即该 URL，`count=20`、`spellcheck=false`），在返回的 `web.results`（或兼容的 `results` 数组）中按去除片段标识和末尾斜杠后的 URL 精确匹配。找到后返回 `url`、`title`、`description` 及上游提供的 `age`、`language`；找不到则抛出 `OBJECT_NOT_FOUND`，非法地址抛出 `OBJECT_INVALID_REF`。

注意：该对象是“已被 Brave 搜索收录并以该 URL 命中的结果条目”，不是任意网页的实时抓取。未收录、需要登录才能访问或长度超过查询上限（400 字符）的 URL 无法定位。已知格式合法的 ref 可直接冷启动解析，不依赖之前的搜索或会话。

## 搜索能力

- 提供 `provides: ["search"]`
- 搜索引擎 ID：`gateway.search:brave-search`
- 将查询词传给 `brave_web_search`，数量取 `options.recallLimit`（默认 10，范围 1–20），每条结果转为指向 `web-page` 的 ref，文本为单行的标题、URL、摘要拼接。
- 上游错误或空查询返回 `ok: false` 和错误信息。

## 部署

`gateway.yaml` 以 stdio 方式启动上游：`npx -y @brave/brave-search-mcp-server@2.2.0`，通过环境变量 `BRAVE_API_KEY` 注入密钥，密钥值使用 `env:BRAVE_API_KEY` 占位，本文件不包含任何实际凭据。运行环境需具备 Node.js 与 `npx`。

## 凭据要求

必须提供有效的 Brave Search API 订阅密钥，并以环境变量 `BRAVE_API_KEY` 暴露给网关进程。缺少密钥、密钥无效或无对应套餐时，上游调用会失败，搜索返回错误，对象解析抛出上游错误。不同搜索能力可能受 Brave 订阅套餐限制，本适配器仅使用文档明确列出的网页搜索基础参数。

## 未实测情况

- 以上实现未在真实网关与真实 `BRAVE_API_KEY` 下实测。
- 上游返回结构依据文档中“更接近原始 Brave Search API 响应”的描述，按 `web.results` 及 `results` 数组做了兼容解析；如上游版本输出结构变化，可能触发 `UPSTREAM_ERROR`。
- `web-page` 的冷启动定位依赖 Brave 搜索对目标 URL 的收录和返回，不保证任意 URL 均可解析。
- 未测试 HTTP 传输、限流、超时重试及套餐差异行为。
