# olud.ai 单源适配器（olud-ai-96105e47）

- 适配器 ID：`olud-ai-96105e47`
- 上游平台：`olud.ai`（MCP Registry 名称 `ai.olud/olud`）
- 上游端点：`https://olud.ai/mcp.php`，远端 Streamable HTTP MCP
- ASG API 版本：`2`
- 提供服务：`mcp`
- 提供搜索：是，引擎 ID 为 `gateway.search:olud-ai-96105e47`
- 访问方式：只读，只通过 `ctx.mcp.call` 调用已绑定的上游工具

平台身份 `olud.ai` 与适配器身份 `olud-ai-96105e47` 分开：前者是数据来源，后者是本包在 ASG 中的 ID，同时用于地址命名空间、搜索运行时名称和 `gateway.yaml` 的扩展键。

## 业务输入与输出

### 1. 搜索候选

业务输入：

- `query`：必填，项目名称、主题或任务描述，例如 `OCR`、`text to speech`、`open-source alternatives to Notion`
- `options.recallLimit`：可选召回数量提示，内部限制在 `1` 到 `100`，未给出时传 `10`

输出为单行候选数组，每项形如：

- `ref`：`olud-ai-96105e47@project=<slug 或 owner/repo>`
- `text`：项目名称、星标/许可证/语言/健康度等摘要和描述，已压成单行

上游实际每次能返回多少条取决于套餐：匿名调用最多 5 条，免费 Key 最多 10 条，付费套餐更高。适配器不会伪造未返回的候选。

### 2. 项目对象 `project`

地址：

`olud-ai-96105e47@project=<slug|owner/repo|github-url>`

业务输入是项目定位符，支持上游 `get_project` 文档列出的三类形式：slug（如 `ollama-ollama`）、`owner/repo`、GitHub URL。地址中的定位符使用 URL 编码。

输出：`{ type: "project", data: <上游项目对象> }`。`data` 保留上游返回的完整项目记录，不在适配器里拼装不存在的字段。

### 3. 模型目录集合 `collection`

地址：

`olud-ai-96105e47@collection?provider=<provider>&max_price_out=<n>&min_context=<n>&free_only=<true|false>&limit=<n>`

业务输入（均可选）：

- `provider`：供应商字符串，例如 `DeepSeek`、`Mistral`
- `max_price_out`：非负数字，每百万输出 token 的最高价格
- `min_context`：非负整数，最小上下文窗口
- `free_only`：`true` 或 `false`
- `limit`：`1` 到 `100` 的整数，未给出时为 `5`

输出：`{ type: "collection", data: { items: [{ ref, text }, ...] } }`。每个 `items` 行只含一个指向 `model` 的引用和单行摘要，不内嵌完整模型数据；调用者按需再解析 `ref`。

上游 `list_models` 没有偏移量或游标参数，因此本集合只有一页，不生成 `links.next`。实际条数仍受上游套餐上限限制。

### 4. 模型对象 `model`

地址：

`olud-ai-96105e47@model?provider=<provider>&max_price_out=<n>&min_context=<n>&free_only=<true|false>&rank=<n>`

业务输入是上述可选筛选条件加 `rank`。`rank` 为在相同筛选条件下、按上游 `list_models` 返回顺序计数的 1 起始序号，必须是 `1` 到 `100` 的整数。

输出：`{ type: "model", data: <完整模型对象>, links: { price: { ref, text } } }`。`links.price` 不预取，调用者需要价格时再解析。

### 5. 价格对象 `price`

地址：

`olud-ai-96105e47@price?provider=<provider>&max_price_out=<n>&min_context=<n>&free_only=<true|false>&rank=<n>`

业务输入与 `model` 相同。适配器读取同一个模型记录，抽取键名匹配 `price` 或 `cost` 的字段，输出：

`{ type: "price", data: { model, provider, prices }, links: { model: { ref, text } } }`

`prices` 是上游模型记录中价格/成本相关字段的原样集合；`model` 和 `provider` 是用于辨识模型的标签。若上游记录完全没有可识别的价格字段，读取失败并返回 `OBJECT_NOT_FOUND`，不构造空价格。

### 读取失败

对象读取失败会抛错，可能包含以下 `code`：

- `OBJECT_INVALID_REF`：地址格式、编码或参数无效
- `OBJECT_NOT_FOUND`：指定序号超出上游当前返回，或模型记录没有可识别价格字段
- `UPSTREAM_INVALID`：上游响应不是预期 JSON 或缺少必要结构
- `UPSTREAM_ERROR`：上游工具返回 `isError: true`，或调用失败

## 上游工具与中间转换

| gateway 源键 | 上游工具 | 用途 |
|---|---|---|
| `olud_ai_search_projects` | `search_open_source_ai` | 搜索项目候选 |
| `olud_ai_get_project` | `get_project` | 冷启动读取指定项目 |
| `olud_ai_list_models` | `list_models` | 读取模型集合、模型对象和价格视图 |

未绑定 `find_alternatives` 和 `trending_projects`：前者没有对应的独立业务对象，后者会重复输出项目候选；需要替代品或趋势项目时由 Agent 使用搜索或已有项目数据在 Python 中组合判断，而不是逐个照搬上游工具。

适配器完成的必要转换：

1. **响应解析**：优先使用 `structuredContent`；否则拼接文本块，跳过一行摘要后解析 JSON，并兼容摘要与 JSON 同处一行的情况。
2. **项目定位**：从搜索或模型/项目记录中按 `slug`、`repo`、`repository`、`full_name`、GitHub URL 等字段提取 `get_project` 可接受的定位符，生成绝对地址。
3. **模型筛选与序号定位**：把地址查询参数解析为 `list_models` 的 `provider`、`max_price_out`、`min_context`、`free_only`、`limit`。单个模型和价格通过 `limit=rank` 读取后取第 `rank` 项，避免硬编码未公开的模型 ID；集合行生成同一筛选条件下的 `rank` 引用。
4. **价格视图**：`price` 不是独立上游工具，而是从 `list_models` 的模型记录中抽取价格相关字段形成的专用视图。
5. **关联关系**：模型与价格通过 `links` 互相指向；集合只放引用。没有预取日志、价格详情或其他后续页。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放入同一个扩展包目录。
2. `asg-extension.json` 的入口为 `index.mjs`，同时声明 `mcp` 服务和搜索运行时 `gateway.search:olud-ai-96105e47`。
3. `gateway.yaml` 将三个原生工具分别绑定为私有 `adapter_only` 源；上游是远端 HTTP MCP，不需要 `npx` 或本地进程。
4. 将 `gateway.yaml` 片段合并进网关配置后加载扩展；三个源键必须与 `index.mjs` 中的 `SOURCE` 完全一致。

## 凭据要求

- **匿名即可读取**：上游明确说明无需 API Key 即可开始使用，因此默认 `gateway.yaml` 不配置凭据头。
- 匿名限制：每日 500 次调用按 IP 共享，每次调用最多返回 5 条；配额在 UTC 00:00 重置。
- **可选 API Key**：免费 Key 将额度改为按 Key 计数并把每次结果提高到 10 条；付费套餐可提高到 25、50、100 条。若要启用，请在 `gateway.yaml` 的三个 `transport` 下增加如下请求头，不要写入真实 Key：

```yaml
headers:
  X-Api-Key: "env:OLUD_AI_API_KEY"
```

然后在部署环境中设置 `OLUD_AI_API_KEY`。本包不包含任何实际凭据。

## 未实测说明

本包依据提供的上游 README、工具参考和 Schema 节选编写，编写过程中没有发起真实网络调用，以下事项未经线上实测：

- 上游工具的真实响应外层结构未在节选中完整给出。代码兼容 `structuredContent`、文本块中的“一行摘要 + JSON”、裸数组，以及 `results`、`projects`、`models`、`items`、`data` 等常见列表键；若实际字段名完全不同，可能需要调整。
- `project` 示例 `ollama-ollama` 来自上游 README 中明确列出的 slug；搜索结果的真实字段集合未展示，代码按 `slug`、`repo`/`repository`、`full_name` 和 GitHub URL 等等价字段提取定位符。
- `model` 和 `price` 示例使用文档明确举例的供应商 `DeepSeek` 加 `rank=1`；这依赖上游确实返回该供应商的模型，且模型记录中存在名称匹配 `price` 或 `cost` 的字段。序号定位还依赖相同筛选条件下上游返回顺序稳定。
- `rank` 超过当前套餐单次结果上限时无法解析；匿名状态下只能可靠访问前 5 项，需要更高 `rank` 或更多集合行时应配置 API Key。
- 适配器不透传 `options.signal`，因为提供的 `ctx.mcp.call` 契约未说明第三个参数；取消行为取决于网关和上游实现。
- 未对 `find_alternatives`、`trending_projects` 做绑定或实测，它们不属于本包公开的业务能力。
