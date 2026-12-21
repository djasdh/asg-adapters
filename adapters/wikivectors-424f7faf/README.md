# WikiVectors 适配器（wikivectors-424f7faf）

## 上游与范围

- 上游：WikiVectors MCP（`com.wikivectors/search`）。
- 上游包与版本：npm `wikivectors@0.32.0`。
- 远端地址：`https://wikivectors.com/mcp/connect`（Streamable HTTP）。
- 站点与文档：`https://wikivectors.com`、`https://wikivectors.com/docs`。
- 本适配器只读绑定三个 MCP 工具：`get_wikipedia_pages`、`answer_wikipedia_question`、`get_wikipedia_page_tables`。不绑定添加关注、回调等写入类工具。

## 对象与地址

| 对象 | 地址格式 | 上游工具 | 凭据 | 说明 |
|---|---|---|---|---|
| `answer` | `wikivectors-424f7faf@answer=<encodeURIComponent(question)>` | `answer_wikipedia_question` | 需要 `WIKIVECTORS_KEY` | 简短回答及引用段落；`answered: false` 是有效结果 |
| `table` | `wikivectors-424f7faf@table=<encodeURIComponent(title)>:<table_index>` | `get_wikipedia_page_tables` | 需要 `WIKIVECTORS_KEY` | 表格序号从 1 开始，返回总表数、章节、标题、列和行 |
| `page` | `wikivectors-424f7faf@page=<encodeURIComponent(title)>` | `get_wikipedia_pages` | 无需凭据，受免费试用额度限制 | 按精确标题冷启动读取页面对象 |

可用示例：

- `wikivectors-424f7faf@page=Ada%20Lovelace`
- `wikivectors-424f7faf@answer=Who%20won%20the%202026%20FIFA%20World%20Cup%3F`
- `wikivectors-424f7faf@table=Tokyo:1`
- `wikivectors-424f7faf@table=List%20of%20tallest%20buildings:1`

问题或标题使用 `encodeURIComponent` 编码；表格序号不是从 0 开始。地址本身携带查询条件，解析时不依赖之前的搜索、工具列表、会话或对话。解析会校验参数，不存在分页游标。

## 凭据要求

- `page`：按上游公开说明可无密钥试用，仍受频率限制。
- `answer`、`table`：上游文档说明需要 `WIKIVECTORS_KEY`（形如 `wv_live_...`）。免费密钥可在 `https://wikivectors.com/account` 获取。
- `gateway.yaml` 中密钥只通过占位符 `env:WIKIVECTORS_KEY` 传入，不包含任何实际凭据。部署时由环境变量提供真实密钥，不要写入仓库或提交到版本库。
- 缺少密钥或密钥无效时，上游错误会映射为 `OBJECT_AUTH_REQUIRED`，不会被伪装成有效对象。
- `page` 来源不配置 Authorization 头，因此不依赖密钥；其余两个来源使用同一环境变量。

## 部署

1. 通过 ASG 部署 `asg-extension.json`、`index.mjs` 与 `gateway.yaml`。
2. 在网关运行环境中设置 `WIKIVECTORS_KEY`，供 `answer`、`table` 使用；仅使用 `page` 时可不设置。
3. 网关按 `search.sources` 中的 `wikivectors_answer`、`wikivectors_table`、`wikivectors_page` 绑定对应上游工具，并由扩展 `wikivectors-424f7faf` 引用。
4. 本适配器直接连接远端 MCP，无需额外启动 `npx wikivectors` 本地进程。

## 行为与错误

- 仅通过 `ctx.mcp.call` 访问上游；不直接请求其他接口，不调用写操作。
- 优先读取 MCP 的 `structuredContent`，否则解析 `content[].text` 中的 JSON；响应缺失或格式不符时抛出 `OBJECT_UNAVAILABLE`。
- `answer` 返回 `query`、`answered`、`answer`、`sources`。上游明确回答不了时返回 `answered: false`，不视为工具错误。
- `table` 要求上游表格对象包含 `columns` 和 `rows`；找不到表格或序号超出范围时抛出 `OBJECT_NOT_FOUND`。
- `page` 返回上游页面对象；上游标记 `found: false` 时抛出 `OBJECT_NOT_FOUND`。
- 错误信息中的 `wv_live_` 密钥样式文本会被脱敏，并截断长度。

## 未实测情况

本次交付未实际联网调用 WikiVectors，也未使用或验证任何真实密钥。`page` 的无密钥特性和三个工具的用途来自公开包文档；`answer`、`table` 的密钥要求同样来自文档，未验证当前线上配额与鉴权响应。表格工具 `get_wikipedia_page_tables` 及返回字段（`tables_total`、`columns`、`rows`，或 `table`/`tables` 包装）尚未经过真实调用核验；如果线上工具名或字段结构不同，适配器会返回错误而不是伪造表格数据。
