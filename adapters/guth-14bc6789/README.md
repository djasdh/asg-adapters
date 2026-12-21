# Guth 研究与新闻适配器（guth-14bc6789）

## 上游与地址

- 上游：Guth 公共 MCP 服务，Registry 名称 `ai.guthlabs/public-mcp`，仓库 `guthlabs/guth-mcp`，固定修订 `214fb82a504df0077da6e3bcf7755ebf6734f120`。
- 上游地址：`https://guthlabs.ai/mcp`，使用 Streamable HTTP。
- 本适配器只绑定已确认存在的只读原生工具：`research_search`、`research_get`、`dataset_get`、`news_today`。未使用写操作、笔记本或需要账户的工具。

## 可寻址对象

- `guth-14bc6789@paper=<id>`：读取论文，调用 `research_get`。
- `guth-14bc6789@dataset=<id>`：读取数据集，调用 `dataset_get`。
- `guth-14bc6789@news=today`：读取当日 AI 新闻摘要，调用 `news_today`，内容随日期变化。

`<id>` 必须替换为上游实际返回的 id。包含 `/`、`:`、`#` 等字符的 id 在地址中按 `encodeURIComponent` 编码；检索结果会自动生成可解析的编码后引用。`news` 只支持固定标识 `today`，不伪造历史日期地址。

## 搜索

声明了搜索引擎 `gateway.search:guth-14bc6789`，只调用 `research_search`。检索结果中的每一条候选必须带有上游返回的真实 id，适配器才会将其转换为 `paper` 或 `dataset` 引用；没有 id 的结果会被跳过，不会用标题或 URL 编造对象地址。错误以 `{ok:false, error:{kind:"api", message}}` 返回。

## 部署

将 `gateway.yaml` 中的 `search.sources` 合并到现有网关配置，并将 `extensions.guth-14bc6789` 放入扩展配置。适配器入口为 `index.mjs`，每个原生工具单独绑定一个 MCP 实例。

## 凭据要求

公开只读工具按上游说明无需账号或凭据，因此配置中没有认证头。若上游后续对读取接口启用授权，需要在 `transport.headers` 中增加如 `Authorization: "env:GUTH_TOKEN"` 的环境变量占位，不能写入实际密钥；此时读取失败可能返回 `OBJECT_AUTH_REQUIRED`。

## 未实测与边界说明

- 本交付未连接 `https://guthlabs.ai/mcp` 实测，也未在当前环境中执行 `tools/list`。工具名来自上游仓库 README，但仓库中提到的 `src/input-schemas.json` 字段级定义未随任务材料提供。
- 实现按上游工具的自然参数调用：`research_search` 传 `{query}`，`research_get` 与 `dataset_get` 传 `{id}`，`news_today` 传 `{}`。如果线上 schema 使用不同参数键，需要以实际 `tools/list` 结果校正。
- 不推断分页参数；单次读取直接返回上游对象。搜索最多返回 `recallLimit` 条（默认 8，上限 50），仅对上游已有结果做截断。
- 上游响应优先读取 `structuredContent`，否则解析文本内容中的 JSON。错误响应不会作为对象返回。
- 列表字段按常见键名 `results/items/hits/matches` 以及 `papers/datasets` 提取；若线上结构完全不同，搜索可能返回空结果而不会生成不可解析引用。
