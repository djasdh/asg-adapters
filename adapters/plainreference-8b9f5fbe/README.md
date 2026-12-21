# PlainReference 适配器

## 上游

- 服务：PlainReference
- 站点：https://plainreference.com/
- MCP 地址：https://plainreference.com/mcp
- 传输：Streamable HTTP
- 权限：公开只读，无凭据；当前配置不需要任何 API Key 或登录。
- 上游仓库：https://github.com/meowsigma/plainreference-data
- 已确认工具：`search_reference`、`get_article`、`list_datasets`
- 上游另有 Markdown resources：`plainreference://articles/<slug>`、`plainreference://llms.txt`。本适配器契约只通过 `ctx.mcp.call` 调用工具，不直接读取 resources。

## 对象与地址

- `plainreference-8b9f5fbe@article=<slug>`
  - 通过 `get_article({ slug })` 读取文章。
  - 示例：`plainreference-8b9f5fbe@article=indexnow-protocol-reference`
- `plainreference-8b9f5fbe@dataset=<id>`
  - 通过 `list_datasets({})` 获取数据集列表，再按 id、slug、标题或文件基名定位。
  - 示例：`plainreference-8b9f5fbe@dataset=agent-instruction-files-matrix-2026-12`
  - 若数据集记录包含文章页面地址，会返回业务关联 `links.article`。
- `plainreference-8b9f5fbe@document=<slug>`
  - 文章正文/Markdown 文档视图，复用 `get_article({ slug })`。
  - 仅返回标题和正文；上游没有可读正文时抛出 `OBJECT_NOT_FOUND`。
  - 示例：`plainreference-8b9f5fbe@document=what-is-agents-md`

## 搜索

搜索入口为 `gateway.search:plainreference-8b9f5fbe`，调用上游 `search_reference({ query })`，将可识别的文章结果转换为 `article` 引用。单条结果文本已压缩为一行，避免被拆成多个候选。

## 部署

1. 将 `gateway.yaml` 片段合入网关配置，确保 `search.sources` 与 `extensions.plainreference-8b9f5fbe` 同时生效。
2. 将 `asg-extension.json` 与 `index.mjs` 放在同一扩展目录。
3. 三个上游工具分别绑定为独立 source，均直连 `https://plainreference.com/mcp`。
4. 不需要安装 npm 依赖；如部署网络需要代理，应在网关层配置。

## 未实测与限制

- 本次未连接真实上游端点进行端到端测试。
- 节选未提供工具入参和返回字段的完整 Schema。实现按已确认的工具名使用 `get_article({ slug })`、`list_datasets({})`、`search_reference({ query })`，并对常见响应包裹做容错；若上游实际 Schema 不同，需要按真实响应调整。
- 数据集 ID 的匹配依赖 `list_datasets` 返回的 id、slug、标题、页面地址或 files 字段，尚未用真实 catalog 响应验证。
- 搜索只读取一次上游查询结果并截断到 `recallLimit`；未验证上游搜索是否支持游标分页。
- `document` 不是独立上游工具，而是 `get_article` 的正文视图；如果文章只返回元数据而不返回正文，该对象会明确报错。
