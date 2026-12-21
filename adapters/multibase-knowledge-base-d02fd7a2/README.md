# Multibase 知识库适配器

## 上游

- 上游服务：Multibase Knowledge Base MCP，注册名 `io.multibase/knowledge-base`，版本 `1.1.0`。
- 代码仓库：`Multibase-io/multibase-mcp`，材料中的修订为 `fac3aa128f77cbdeff24c346b4b76241baf9a3b7`。
- 官方说明：<https://docs.multibase.io/mcp>、<https://multibase.io/mcp>。
- 默认地址：`https://docs.multibase.io/mcp`，传输方式为无状态 Streamable HTTP，返回 JSON。
- 自定义门户：每个 Multibase 帮助中心门户使用自己的只读端点 `https://<portal-host>/mcp`。本适配器默认绑定公开演示门户 `docs.multibase.io`；如需其他门户，只修改 `gateway.yaml` 中四个 source 的 `url`。

## 凭据与只读约束

- 默认公开演示门户无需 API Key、Cookie 或其他登录凭据，也无需额外请求头。
- 上游说明所有工具均为只读且只返回已发布的公开内容；本适配器只绑定并调用 `search_kb`、`search_api`、`get_article`、`get_api_operation`。
- 若某个自定义门户将来启用访问控制，其凭据应由部署环境提供并通过 `headers` 的 `env:NAME` 方式注入；当前材料没有要求，也没有配置任何实际凭据。
- 不需要环境变量。若改用私有门户，需要由部署方自行配置，本适配器未假设其凭据可用。

## 对象与地址

适配器 ID 为 `multibase-knowledge-base-d02fd7a2`，对象地址以该 ID 为前缀。

### `article`

- 地址：`multibase-knowledge-base-d02fd7a2@article=<slug>`。
- 调用链：`get_article({slug})`。
- 返回类型为 `article`，数据为上游文章对象；若上游只返回 Markdown 文本，则返回包含 `markdown` 和 `slug` 的对象。
- slug 会在地址中做百分号编码，解析时恢复。

### `release`

- 地址：`multibase-knowledge-base-d02fd7a2@release=<slug>`。
- 调用链：`get_article({slug})`。上游文档说明 `get_article` 同时可以解析更新日志条目 slug。
- 返回类型为 `release`。
- 上游没有独立的更新日志详情工具，因此无法在本适配器内额外校验某个 slug 确实属于更新日志而非普通文章；已知正确的更新日志 slug 可以冷启动读取。

### `api`

- 地址：`multibase-knowledge-base-d02fd7a2@api=<operation>`，其中 `<operation>` 按上游 `get_api_operation` 文档接受 operationId、slug 或 `"GET /path"` 形式。
- 调用链：`get_api_operation({operation})`。
- 返回类型为 `api`，数据为上游 API 操作对象；若上游只返回 Markdown 文本，则返回包含 Markdown 和定位信息的对象。

## 搜索

扩展提供 `gateway.search:multibase-knowledge-base-d02fd7a2`，只返回一行式文本结果，适合模型召回。

- 文章：调用 `search_kb({query, limit})`，从标题、slug、摘要生成 `article=...` 引用。
- API 操作：调用 `search_api({query, limit})`，从方法、路径、摘要、操作 slug 生成 `api=...` 引用。
- 两类结果交替合并，并按 `options.recallLimit` 截断；每个上游请求数量限制在 1 至 100。
- 查询少于 2 个字符时直接失败，因为上游 `search_kb` 要求至少 2 个字符。
- 任一来源失败但另一来源有结果时仍返回已有结果；全部失败或没有任何结果且存在失败时返回 `{ok:false, error:{kind:"api", ...}}`。
- 搜索不覆盖更新日志；更新日志需要先通过上游 `list_changelog` 或其他渠道获得 slug，再使用 `release=` 地址读取。本适配器未绑定 `list_changelog`。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入扩展目录，扩展键与 manifest 的 `id` 一致。
2. 将 `gateway.yaml` 合并到网关配置，四个 source 分别绑定一个原生只读工具，并全部列入该扩展的 `mcp_sources`。
3. `search.sources.*` 中的 source 名与代码中的 `SRC` 常量一一对应，修改时需同步。
4. 重启或重新加载网关后，先通过搜索发现真实 slug，再使用返回的引用冷启动 `resolve`。

## 未实测与已知限制

- 未在本次编写环境中启动网关或访问上游，因此没有实际调用结果可报告；地址、工具名、参数与返回字段均依据所给注册表、README 节选和工具说明实现。
- 上游响应可能使用 `structuredContent`，也可能是 JSON 文本；详情工具还允许纯 Markdown 文本。实现对结果字段做了保守兼容解析，但没有上游完整输出 Schema，字段名差异可能导致部分元数据缺失。
- 未在材料中找到可确认可用的具体文章、更新日志或 API 操作 slug；manifest 中的 `<article-slug>`、`<changelog-slug>`、`<operation-slug>` 是格式示例，不是已核实的线上 ID。真实引用应由搜索结果给出。
- 上游说明中存在 `Citation` 相关对象，但所给材料没有提供独立可寻址的引用工具或返回 Schema，因此未声明 `citation` 类型，避免编造地址和字段。
- 未实现分页集合对象；`search_kb` 与 `search_api` 的 `limit` 参数在适配器内限制为 1 至 100。
- 没有调用任何写工具，上游材料也说明全部工具只读。
