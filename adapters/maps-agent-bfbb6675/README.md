# Maps Agent 本地商家知识库适配器

## 上游与地址

- 上游：Maps Agent MCP，`com.maps-agent/knowledge`，版本证据为 `1.5.0`。
- 仓库：`https://github.com/maps-agent/mcp`。
- MCP 地址：`https://maps-agent.com/mcp`，Streamable HTTP。
- 适配器 ID：`maps-agent-bfbb6675`。平台 `google` / `google-maps` 仅作为上游业务领域，不写进适配器身份。

## 可读取对象

- `maps-agent-bfbb6675@term=<术语>`：调用 `define_term` 读取术语释义。
- `maps-agent-bfbb6675@page=term:<术语>`：先调用 `define_term` 取得 `id`，再调用 `fetch` 读取完整页面。
- `maps-agent-bfbb6675@page=id:<页面id>`：直接按上游页面 `id` 调用 `fetch`；搜索结果使用此形式。
- `maps-agent-bfbb6675@ranking=maps`、`maps-agent-bfbb6675@ranking=ai_answers`：调用 `get_ranking_factors`。
- `maps-agent-bfbb6675@plans=current`：调用 `get_plans`。
- `maps-agent-bfbb6675@changelog=latest`：调用 `get_changes`，不传 `since`，返回最新变更列表。

示例中的 `map pack` 来自上游文档列出的术语查询示例。下一页的 `id`、搜索结果的 `id` 均来自上游实际响应，不在本地伪造。

## 搜索

搜索调用上游 `search`，请求参数为 `query` 和 `limit`。只有上游结果提供 `id` 时才生成可解析的 `page=id:` 引用；摘要文本由标题、摘要和页面地址合并为单行。未提供可用 `id` 的结果会被跳过，避免生成无法解析的引用。

## 凭据与只读范围

- 上游文档声明无需登录或 API Key；本适配器不发送认证头，也不需要任何凭据环境变量。
- 仅绑定只读工具：`search`、`fetch`、`define_term`、`get_ranking_factors`、`get_plans`、`get_changes`。
- 未调用或绑定 `audit_business`、`send_feedback` 等提交数据或产生后续处理的工具。
- 未适配 `profile` 审核对象，因为对应能力需要提交业务数据，不符合本次只读范围。

## 部署

- 网关加载 `index.mjs`，按 `asg-extension.json` 注册对象和搜索入口。
- `gateway.yaml` 为六个上游工具分别建立远端 MCP 源，全部通过 `https://maps-agent.com/mcp` 访问，每个工具单独使用对应实例，并设置 30 秒超时。
- 本适配器使用远端 HTTP，不需要本地 `npx` 启动命令，也不引入额外 npm 依赖。

## 未实测情况

本次未连接 Maps Agent 线上服务实测，未验证远端限流、字段大小限制或返回体积。对象地址解析、MCP 错误转换和搜索结果引用逻辑均按所提供的 README 与工具契约实现；搜索结果的 `id` 字段来自上游结果对象的常规字段，实际响应若缺少该字段，将跳过对应条目而不会伪造引用。线上响应可能因上游版本变化而出现字段差异。
