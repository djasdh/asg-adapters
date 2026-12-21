# Carbon.fyi 单源适配器

适配器标识：`fyi-carbon-carbon-fyi-e434ff73`  
上游服务：`fyi.carbon/carbon-fyi`，远程 MCP 地址 `https://www.carbon.fyi/api/mcp`  
业务领域：自愿碳市场新闻、碳信用记录与公开碳价数据。

## 一、业务能力与地址

适配器只暴露业务对象读取和关键词搜索，不把上游工具逐个照搬为独立业务能力。

### 1. `carbon` 对象

- 业务含义：碳信用项目或碳市场记录。
- 集合地址：`fyi-carbon-carbon-fyi-e434ff73@carbon=all`
  - 输入：无额外业务参数。
  - 输出：`{ type: "carbon", data: { items: [{ ref, text? }, ...] } }`。
  - 每个 `ref` 均可直接用于下一次 `resolve`。
- 单对象地址：`fyi-carbon-carbon-fyi-e434ff73@carbon=<id>`
  - 输入：地址中的对象标识，或先读取集合获得引用。
  - 输出：`{ type: "carbon", data: <对象> }`。
- 搜索入口：`gateway.search:fyi-carbon-carbon-fyi-e434ff73`
  - 输入：查询词、`recallLimit`。
  - 输出：`{ ok, latencyMs, results: [{ ref, text }] }`，失败时为 `{ ok:false, error:{ kind:"api", message } }`。

### 2. `news` 对象

- 业务含义：自愿碳市场新闻。
- 集合地址：`fyi-carbon-carbon-fyi-e434ff73@news=latest`
  - 输入：无额外业务参数，读取上游返回的最新一页新闻。
  - 输出：`{ type: "news", data: { items: [{ ref, text? }, ...] } }`。
- 单对象地址：`fyi-carbon-carbon-fyi-e434ff73@news=<id>`
  - 输入：新闻标识。
  - 输出：`{ type: "news", data: <新闻对象> }`。

### 3. `price` 对象

- 业务含义：公开碳价记录。
- 集合地址：`fyi-carbon-carbon-fyi-e434ff73@price=latest`
  - 输入：无额外业务参数，读取上游返回的最新一页价格记录。
  - 输出：`{ type: "price", data: { items: [{ ref, text? }, ...] } }`。
- 单对象地址：`fyi-carbon-carbon-fyi-e434ff73@price=<id>`
  - 输入：价格记录标识。
  - 输出：`{ type: "price", data: <价格对象> }`。

## 二、输入、输出与边界

- 对象读取只做单次定位读取，不预取新闻正文、价格历史或其他关联对象。
- 集合中的行只生成可解析引用，不生成上游不存在的 ID。
- 集合读取不自动翻页；上游如返回游标，后续版本可再通过明确地址补充，不在本版本猜测游标字段。
- 单对象读取若上游返回列表，会按请求标识精确匹配；匹配不到即抛出 `OBJECT_NOT_FOUND`，不把第一项当作目标。
- 上游错误统一抛出 `OBJECT_UPSTREAM_ERROR`；疑似认证失败的响应抛出 `OBJECT_AUTH_REQUIRED`；地址格式错误抛出 `OBJECT_INVALID_REF`。
- 搜索只调用碳信用/碳市场检索工具，不混合新闻与价格；跨对象组合、筛选、分析由 Agent 在 Python 中完成。
- 所有结果文本都会压缩为单行，避免搜索结果被换行拆成多个候选。

## 三、上游工具与必要中间转换

| 网关源键 | 原生工具 | 用途 | 适配器传给上游的参数 |
| --- | --- | --- | --- |
| `fyi_carbon` | `carbon` | 碳信用/碳市场集合、搜索、单对象 | 集合为 `{}`；搜索为 `{ query, limit }`；单对象为 `{ id }` |
| `fyi_news` | `news` | 最新新闻集合、单篇新闻 | 集合为 `{}`；单对象为 `{ id }` |
| `fyi_price` | `price` | 最新价格集合、单条价格 | 集合为 `{}`；单对象为 `{ id }` |

必要转换：

1. **响应解包**：优先读取 MCP `structuredContent`；否则读取 `content[].text` 并尝试 `JSON.parse`。支持数组响应，以及 `items`、`results`、`articles`、`prices`、`records`、`rows`、`data` 等常见容器。
2. **记录标识提取**：依次识别 `id`、`_id`、`slug`、`uuid`、`projectId`、`project_id`、`articleId`、`newsId`、`priceId`、`url`、`link`。
3. **地址编码**：对象标识经 `encodeURIComponent` 写入地址，解析时再解码，避免标识中的特殊字符破坏地址格式。
4. **ID 类型转换**：纯数字且可安全表示的标识在单对象调用时转为数字，其余保持字符串；匹配时统一按字符串比较。
5. **文本生成**：集合行文本和搜索文本由标题类字段与摘要类字段拼接，并压缩空白字符；缺失时回退为记录标识。
6. **错误转换**：MCP `isError`、网络异常、无有效列表结构、无可用标识等情况都会转为明确错误，不伪装成正常对象。

## 四、部署方式

1. 将 `asg-extension.json` 作为扩展清单注册，入口为同目录的 `index.mjs`。
2. 将 `gateway.yaml` 片段合并到网关配置的 `search.sources` 和 `extensions` 中。
3. 三个 `mcp_sources` 均指向同一个远程 MCP 服务，但分别绑定一个原生工具；修改网关配置时需保持 `ctx.mcp.call` 使用的源键 `fyi_carbon`、`fyi_news`、`fyi_price` 不变。
4. 网关运行环境需要能够访问 `https://www.carbon.fyi/api/mcp`，并允许出站 HTTPS。
5. 适配器不依赖 npm 包、本地 stdio 进程或额外 Python 库。

## 五、凭据要求

- 上游注册信息标注为只读、无密钥（read-only, keyless），因此当前片段未配置认证头。
- 若实际部署时上游要求认证，应在网关的远程传输配置中通过 `headers` 使用 `env:NAME` 占位注入，例如 `Authorization: "env:CARBON_FYI_TOKEN"`，不得把真实密钥写入清单、适配器代码或仓库。
- 若认证缺失，对象读取会返回 `OBJECT_AUTH_REQUIRED`，搜索会返回 `ok:false` 并在错误消息中说明认证失败。

## 六、未实测与上线核对

- 本次交付未连接线上 MCP 服务实测，未验证具体记录内容、分页行为、实际新闻数量或价格字段完整性。
- 所给任务节选只提供服务注册信息，没有包含上游 `tools/list` 的完整 JSON Schema。因此当前实现按对象名将三个原生工具绑定为 `carbon`、`news`、`price`，并采用最小参数契约：集合调用不传参数、单对象传 `id`、搜索传 `query` 与 `limit`。这些工具名和参数形态是上线前必须核对的部分。
- 上线前请调用上游 `tools/list` 确认真实工具名与参数名；如差异仅涉及工具名，只需修改 `gateway.yaml` 的 `tool` 字段；如参数名不同，还需同步调整 `index.mjs` 中集合、单对象与搜索的调用参数。
- 当前地址中的 `all`、`latest` 为保留集合入口；若上游真实对象标识恰好为这些单词，需要在上线前改用其他集合入口词，避免歧义。
