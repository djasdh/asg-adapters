# DocForge AI Agent 工具集适配器（Apify）

适配器 ID：`docforge-ai-agent-suite-apify-0acb1589`

## 上游与地址

- 平台：Apify 托管 MCP，远程 Streamable HTTP。
- 基础地址：`https://mcp.apify.com`
- 本适配器按工具过滤后接入三个上游工具：
  - `docforge1/sec-edgar-filings-mcp`
  - `docforge1/rss-sitemap-markdown-monitor`
  - `docforge1/document-table-markdown-extractor`
- 所有业务读取均通过 `ctx.mcp.call` 完成，不直接访问 Actor、EDGAR、RSS 或文档站点。

## 部署

1. 将 `gateway.yaml` 中的三个 `search.sources` 条目合并到网关配置，并保留 `extensions` 下的 `mcp_sources` 列表。
2. 为网关进程设置环境变量 `APIFY_MCP_AUTHORIZATION`，其值应为完整的 HTTP 头内容，例如 `Bearer <Apify API Token>`。
3. 重新加载网关后，通过适配器 ID 及对应类型的 ref 访问对象。

## 凭据要求

- 上游需要 Apify 凭据。配置仅使用 `env:APIFY_MCP_AUTHORIZATION` 占位，不包含实际令牌。
- 未配置有效凭据时，上游会返回鉴权错误，适配器会将其作为 `OBJECT_AUTH_REQUIRED` 抛出，不会把错误响应当作业务对象。
- 本项目没有可匿名读取的实际示例；清单中的示例仅展示真实可解析的 ref 格式。

## 对象与定位

- `filing=<ticker-or-query>`：SEC EDGAR 查询，示例 `filing=NVDA`。调用参数为 `query`。
- `rss-feed=<url-encoded-feed-url>`：RSS/Atom/JSON Feed/Sitemap 地址，地址须 URL 编码。调用参数为 `url`。
- `table=<url-encoded-document-url>`：PDF、DOCX、XLSX、CSV 或 HTML 文档地址，地址须 URL 编码。调用参数为 `url`。
- 输出保留上游结构化结果；数组包装为 `items`，非 JSON 文本包装为 `text`。未推断上游响应中不明确的关联关系，因此不生成 `links`。
- 未提供搜索入口；现有材料不足以把该套工具映射为可稳定定位业务对象的通用搜索。

## 未实测与待核对事项

- 材料只包含服务元数据与 README，没有提供 MCP `tools/list` 结果或各工具的 `inputSchema`。
- 当前 `gateway.yaml` 中的原生工具名取自服务器 URL 的 `tools` 参数。若 Apify 在 MCP 协议层返回规范化名称（例如将 `/` 替换为 `--`），应按实际 `tools/list` 调整 `tool` 字段。
- 当前 `filing` 使用 `query`、`rss-feed` 和 `table` 使用 `url` 作为入参键；这些键尚未通过实际 `inputSchema` 或在线调用验证，若上游要求其他字段名，需要按实际 Schema 修正适配器。
- 没有可用的 Apify 凭据，因此三个对象及鉴权错误分支均未做端到端实测。
- 未接入其余三个上游工具（临床/FDA、SEO/GEO 审计、域名情报），因为任务对象清单未要求，且材料未给出可核验的输入输出 Schema。
- 未实现写操作、分页推断、重试或凭据缓存。
