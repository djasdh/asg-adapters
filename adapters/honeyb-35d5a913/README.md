# Honeyb 单源适配器（honeyb-35d5a913）

## 业务能力

本适配器只暴露两个可直接读取的业务对象：

- `model`：Honeyb 支持的 AI 引擎/模型目录。`model=<engine_id>` 返回指定引擎条目，`model=*` 返回引擎集合。
- `api`：Honeyb API 账户的预付额度状态，当前仅支持 `api=balance`。

适配器不提供搜索能力，未声明 `provides: ["search"]`。Honeyb 的任务结果、引用、排名检查、SERP、AI Overview 等工具虽然在上游存在，但材料没有给出这些工具的完整参数 Schema，也没有给出可直接读取的真实任务 ID、检查 ID 或品牌查询参数；为避免伪造参数或伪造 ID，本版本不将其包装成对象。`get_check`、`find_brands_ai_recommends` 虽可在无密钥时调用，但同样缺少可验证的参数定义与真实示例，因此未暴露。

## 业务输入与输出

### `model`

输入地址：

- `honeyb-35d5a913@model=chatgpt`：读取单个引擎。
- `honeyb-35d5a913@model=*`：读取引擎集合。
- `honeyb-35d5a913@model`：等同于集合读取。

输出：

- 单个引擎：`{ "type": "model", "data": <上游返回的该引擎条目> }`。
- 集合：`{ "type": "model", "data": { "items": [{ "ref": "honeyb-35d5a913@model=<id>", "text": "<名称>" }] } }`。

`engine_id` 来自 `list_engines_and_prices` 返回条目中的 `id`、`engine`、`key`、`slug` 或 `name` 字段；优先使用显式 ID 字段。无法从响应中识别引擎列表或条目缺少标识时抛错。

### `api`

输入地址：

- `honeyb-35d5a913@api=balance`：读取账户预付额度。

输出：

- `{ "type": "api", "data": <get_balance 返回的额度数据> }`。

## 上游工具及中间转换

| 适配器对象 | 上游 MCP 工具 | 调用参数 | 中间转换 |
| --- | --- | --- | --- |
| `model` | `list_engines_and_prices` | 无参数对象 `{}` | 从 `structuredContent` 或首个文本内容中的 JSON 解析响应；优先取 `engines`、`models`、`items`、`data`、`result` 数组，否则取响应中的首个对象数组或对象映射；按显式 ID 字段去重生成可解析引用；指定 ID 时在完整列表中精确匹配，不做近似匹配。 |
| `api` | `get_balance` | 无参数对象 `{}` | 直接解析并返回上游 JSON 数据。 |

所有调用均通过 `ctx.mcp.call` 只读访问上游，不创建任务、不消耗额度、不预取关联对象。上游返回 `isError` 或传输错误时，若内容疑似 401、鉴权、API Key 或 Bearer 问题，返回 `OBJECT_AUTH_REQUIRED`；其他错误直接抛出。未知对象或未知 `api` 子地址返回 `OBJECT_INVALID_REF`，不存在的引擎返回 `OBJECT_NOT_FOUND`。

## 部署

将 `gateway.yaml` 中的两个私有来源绑定到 Honeyb 托管 MCP 端点：

- 端点：`https://platform.honeyb.ai/mcp`
- 传输：Streamable HTTP
- 认证头：`Authorization: Bearer <HONEYB_API_KEY>`

`gateway.yaml` 使用 `env:HONEYB_API_KEY` 占位，不包含实际凭据。网关按原样替换环境变量时，`HONEYB_API_KEY` 应设置为完整的 `Bearer hb_live_...` 值；若部署环境会额外添加 `Bearer` 前缀，则只填 `hb_live_...`。密钥在 https://app.honeyb.ai/auth/developer 创建，不要写入仓库或日志。

## 凭据要求

`list_engines_and_prices` 和 `get_balance` 虽然不消耗额度，但根据上游说明，工具调用需要 Honeyb API Key。缺少或错误密钥时会得到 401 或鉴权错误，适配器将其标记为 `OBJECT_AUTH_REQUIRED`。本适配器没有无需凭据即可成功读取的示例对象。

## 未实测情况

本次交付未连接真实 Honeyb 端点进行实测，也没有可用 API Key。代码依据仓库 README 中列出的工具名称、用途、认证方式和引擎 ID 实现。`list_engines_and_prices` 与 `get_balance` 的具体响应字段没有在材料中给出，因此解析逻辑对常见响应包装做了兼容，但实际字段结构、引擎条目的 ID 字段名以及余额返回形态仍需在有密钥的环境中验证。若上游返回结构与预期不符，适配器会明确抛错，不会返回空壳数据。
