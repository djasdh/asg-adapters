# picsha-ai-1ab3b17c

Picsha AI 媒体库的 ASG 单源适配器。只暴露只读业务能力：搜索候选、读取单个媒体资产、读取单个 DAM 收藏集合及其一页资产。

## 业务输入

- 搜索：一个自然语言或关键词查询字符串。搜索运行时接收 `options.recallLimit`，默认 5；上游 `search_assets` 最多只返回 5 个资产候选。
- 图片读取：`picsha-ai-1ab3b17c@image=<资产ID>`。
- 视频读取：`picsha-ai-1ab3b17c@video=<资产ID>`。
- 文档读取：`picsha-ai-1ab3b17c@document=<资产ID>`。
- 收藏集合读取：`picsha-ai-1ab3b17c@collection=<集合ID>`，翻页使用 `picsha-ai-1ab3b17c@collection=<集合ID>&page=<页码>`。
- 资产 ID 和集合 ID 来自搜索结果、集合 `links` 或调用方已知的真实 ID。示例中的 `REPLACE_WITH_ASSET_ID`、`REPLACE_WITH_COLLECTION_ID` 只是格式占位符，不是可用对象。

## 业务输出

- 搜索成功返回 `{ ok: true, latencyMs, results: [{ ref, text }] }`；失败返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。每个 `text` 是单行摘要，包含类型、名称、MIME、状态、创建时间、标签等可用字段，不返回上游内嵌的 base64 缩略图。
- 读取图片、视频或文档返回 `{ type, data }`，`data` 是上游 `get_asset` 返回的资产对象；适配器会校验 `mimeType` 与地址中的类型一致。
- 读取集合返回 `{ type: 'collection', data, links? }`。`data` 包含上游集合字段、`items` 引用记录数组和 `pagination`；有下一页或上一页时通过 `links.next` / `links.prev` 给出可解析引用，不预取后续页。
- 对象读取失败时抛出带 `code` 的错误，例如 `OBJECT_INVALID_REF`、`OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`、`OBJECT_UPSTREAM_ERROR`。

## 上游工具与中间转换

- `search_assets`：传入 `{ query, mode: 'ai', sort: 'relevance' }`，不传 `threshold`，避免关闭上游默认的相似度过滤。解析 `content` 中的文本块 JSON，跳过非 JSON 文本块；按 `mimeType` 识别 `image/*`、`video/*`、`text/*` 及常见文档 MIME，生成对应类型的 `ref`。无法识别为这三类的资产不生成候选。搜索结果达到 `recallLimit` 后不再补充集合。
- `list_dam_groups`：仅在资产候选未填满 `recallLimit` 时调用，传入 `{ kind: 'all', search: query, limit: 剩余名额, page: 1 }`，把返回的集合映射为 `collection` 候选。集合检索失败时，如果已有资产候选则保留资产结果；如果没有任何结果则返回错误。
- `get_asset`：用地址中的资产 ID 直接读取，不依赖之前的搜索或会话。返回对象后按 `mimeType` 校验类型。
- `get_dam_group`：用集合 ID 和页码读取一页资产，固定每页 20 条，上游返回 `{ collection, assets: { results, pagination } }`。适配器把 `results` 映射为 `items` 引用记录，并根据 `pagination` 生成 `links.next` / `links.prev`。上游要求集合 ID 或精确名称，这里只生成 ID 引用，避免同名歧义。
- 所有上游调用都只通过 `ctx.mcp.call` 完成；没有调用上传、更新、删除、恢复、审核、生成式渲染、摘要、重分析或支持升级等写操作或非读取工具。

## 部署与凭据

- 交付文件：`asg-extension.json`、`index.mjs`、`gateway.yaml`、`README.md`。
- 网关使用 stdio 启动固定 npm 包 `@picsha-ai/mcp-server@2.5.2`，命令为 `npx -y @picsha-ai/mcp-server@2.5.2`。
- 必须提供 Picsha API Key。`gateway.yaml` 只写 `PICSHA_API_KEY: env:PICSHA_API_KEY` 占位，实际密钥由部署环境注入，不能写进文件。
- 该 Key 决定可读取的媒体库范围：组织 Key 可读取组织范围资产，个人 Key 限于其所有者资产。`PICSHA_EXTERNAL_USER_ID` 在 stdio 服务器中不会缩小读取范围；需要按最终用户隔离时应改用上游托管 MCP 端点，本适配器未采用该传输。
- `gateway.yaml` 通过 `PICSHA_TELEMETRY: "off"` 关闭 stdio 包的用量上报；如部署方需要上报，可删除该环境变量。
- 网关私有绑定为 `picsha_search_assets`、`picsha_get_asset`、`picsha_list_dam_groups`、`picsha_get_dam_group`，均设置 `adapter_only: true`，并全部列入 `extensions.picsha-ai-1ab3b17c.mcp_sources`。

## 未实测情况

- 本交付没有可用的 Picsha API Key，未对 `search_assets`、`get_asset`、`list_dam_groups`、`get_dam_group` 做真实网络调用验证，也没有凭据无关的可直接读取示例。
- 示例地址仅展示格式；实际读取前必须替换为搜索返回或调用方已知的真实资产 ID、集合 ID。
- 资产字段、集合字段和错误文本以真实上游响应为准；适配器只依赖上游源码中明确出现的 `id`、`mimeType`、`results`、`collection`、`assets.results`、`assets.pagination` 等结构，并对缺失或异常响应抛出错误。
