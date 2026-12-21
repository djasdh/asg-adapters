# tokentide-dd7b6e85

Tokentide MCP 的只读 ASG 单源适配器。对外提供三个业务对象（模型、模型定价、潮汐表）和一个模型搜索能力。所有上游读取都通过 `ctx.mcp.call` 调用 `gateway.yaml` 中声明的私有绑定，不执行写操作、不生成媒体、不访问账户数据。

## 业务输入与输出

### 对象 `model`

- 地址：`tokentide-dd7b6e85@model=<model_id>`
- 业务输入：模型目录中的精确 `id`，例如 `muse-image-2`。
- 上游工具：`list_models`，参数 `{type}`。按文档列出的类型 `text`、`image`、`inpaint`、`video`、`tts`、`music` 依次查询，找到 `id` 精确相等的条目后停止；不取近似匹配。
- 输出：`{ type: "model", data: <模型目录条目>, links: { price, table } }`。
- `links.price` 指向同一模型的 `price` 对象，`links.table` 指向当前潮汐表；关联对象不预取。
- 错误：未找到为 `OBJECT_NOT_FOUND`；上游返回鉴权错误为 `OBJECT_AUTH_REQUIRED`；其余上游错误为 `UPSTREAM_ERROR`；地址不合法为 `OBJECT_INVALID_REF`。

### 对象 `price`

- 地址：`tokentide-dd7b6e85@price=<model_id>`
- 业务输入：与 `model` 相同的精确模型 `id`。
- 上游工具：与 `model` 相同，通过 `list_models` 定位模型条目，然后读取该条目的 `tokentide` 定价对象。
- 输出：`{ type: "price", data: { model_id, ...tokentide }, links: { model, table } }`。
- 说明：本对象只返回模型目录中记录的定价元数据，不调用 `get_market`；实时倍率与潮汐时段由调用者结合 `table` 对象在 Python 中计算。
- 错误：模型不存在或条目缺少 `tokentide` 定价对象时为 `OBJECT_NOT_FOUND`；其余同上。

### 对象 `table`

- 地址：`tokentide-dd7b6e85@table=current`
- 业务输入：无参数，表示当前市场快照。
- 上游工具：`get_market`，参数 `{}`。
- 输出：`{ type: "table", data: <get_market 原始对象> }`。按文档，该对象包含实时倍率、Low Tide 状态和当日潮汐表。
- 说明：原样返回上游市场对象，不预取模型目录，也不添加无法保证可解析的 links。
- 错误：上游调用失败为 `UPSTREAM_ERROR`，鉴权错误为 `OBJECT_AUTH_REQUIRED`。

### 搜索能力

- 引擎身份：`engine.group` 为 `gateway.search`，`engine.name` 为 `tokentide-dd7b6e85`，`engine.id` 为 `gateway.search:tokentide-dd7b6e85`，与 manifest 的 `search_engines[0].id` 一致。
- 业务输入：查询字符串；`options.recallLimit` 控制召回数，默认 20，上限 50。
- 上游工具：并行调用 `list_models` 的六种 `type`，按模型 `id` 去重。
- 匹配方式：查询按空白分词并转为小写，所有词都必须出现在模型的 `id`、`name`、`type`、`description` 拼接文本中。
- 输出：成功为 `{ ok: true, latencyMs, results: [{ ref, text }] }`，其中 `ref` 形如 `tokentide-dd7b6e85@model=<编码后的模型ID>`，`text` 为单行摘要；失败为 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 搜索结果是可冷启动直接 `resolve` 的候选引用，不依赖之前的搜索、会话或对话。

## 上游工具与必要的中间转换

| 上游工具 | 网关绑定名 | 用途 | 中间转换 |
| --- | --- | --- | --- |
| `list_models` | `tokentide_dd7b6e85_list_models` | 读取模型目录；支撑 `model`、`price` 和搜索 | 按文档类型循环或并行查询；兼容数组、`{data:[...]}`、`{models:[...]}` 三种响应外形；按 `id` 精确匹配；`price` 从条目中提取 `tokentide` 字段 |
| `get_market` | `tokentide_dd7b6e85_get_market` | 读取当前市场与潮汐表；支撑 `table` | 无字段改写，校验为对象后原样返回 |

未使用 `explain_pricing`、`estimate_cost`、`get_account`、`get_usage`、`chat_completion`、图像/视频/音乐生成工具或 `link_local_scripts`；这些能力不属于本适配器对外提供的只读业务对象。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放入同一扩展目录。
2. manifest 的 `id`、`gateway.yaml` 中 `extensions` 的键都必须严格为 `tokentide-dd7b6e85`。
3. `gateway.yaml` 中两个 `search.sources` 键名必须与 `index.mjs` 中的 `LIST_MODELS_SOURCE`、`GET_MARKET_SOURCE` 完全一致。
4. 远端传输为 streamable HTTP，地址使用注册表中的 `https://api.tokentide.app/mcp`，超时 30000 毫秒。
5. `index.mjs` 为无依赖的单文件 Node ESM，不需要构建步骤或额外 npm 包。

## 凭据要求

- 仓库文档说明：无需登录即可读取实时市场、潮汐表和模型目录，因此 `gateway.yaml` 未配置 `Authorization` 头。
- 如果实际部署的 MCP 端点对这两个工具也要求 OAuth 或令牌，需要在网关层补充鉴权配置（密钥只能使用 `env:NAME` 占位），或由平台完成授权流程；适配器会把上游鉴权错误映射为 `OBJECT_AUTH_REQUIRED`。
- 本适配器不包含任何真实凭据，也不直接读取环境变量。
- 账户余额、用量、付费调用和媒体生成均需要 Tokentide 账户授权，本适配器未实现这些对象。

## 未实测情况

- 未在真实 Tokentide MCP 端点上执行过调用；以上行为基于任务提供的仓库文档、REST 接口说明和工具名称证据实现。
- 证据没有给出 MCP 工具的完整 `inputSchema`。`list_models` 的 `type` 参数依据文档中的 REST `GET /models?type=image|inpaint|video|tts|music|text` 推导；`get_market` 以空对象 `{}` 调用。如果真实 MCP 工具的参数名或类型枚举不同，需要按真实 Schema 调整 `MODEL_TYPES` 和调用参数。
- 模型目录响应解析兼容顶层数组、`{data:[...]}` 和 `{models:[...]}`；如果实际响应的外层字段不同，会返回 `UPSTREAM_ERROR`。
- `price` 对象依赖模型条目中存在 `tokentide` 定价对象；文档描述了该字段，但未提供完整样例，字段缺失时会报 `OBJECT_NOT_FOUND`。
- `table` 对象原样返回 `get_market` 的市场对象，未假定其内部潮汐表字段名，调用者应先检查实际返回结构再在 Python 中解析。
- 示例模型 `muse-image-2` 来自仓库中标注为已对实时 Tokentide 验证的模型清单；如果上游目录调整了模型 ID，需要同步更新 manifest 示例。
- 搜索的字段匹配仅基于模型目录中实际返回的 `id`、`name`、`type`、`description`；如果上游目录不返回描述或名称，搜索只覆盖实际存在的字段。
