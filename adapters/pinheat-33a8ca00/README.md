# pinheat-33a8ca00

PinHeat 的 ASG 单源适配器。适配器身份 `pinheat-33a8ca00` 与平台身份分开：上游是 PinHeat 托管的 MCP 服务，数据平台是 Google Maps 地理网格排名。

本包只对外提供一个只读业务对象 `map`，用于按扫描 ID 冷启动读取一次已经存在的 PinHeat 排名扫描。不暴露创建扫描、线索发现、AI 回答检查、评论节奏检查或账户工具。

## 业务对象

### `map`

- 业务含义：PinHeat 对某个 Google Maps 商家、某个关键词执行的地理网格排名扫描结果。
- 引用格式：`pinheat-33a8ca00@map=<scanId>`
- 示例：`pinheat-33a8ca00@map=9f8ae8f984144de3`
  - 该示例来自上游仓库 README 的示例提示“Read scan 9f8ae8f984144de3”。
- 业务输入：引用地址中的 `scanId`，只允许字母、数字、下划线和连字符，且不能为空。
- 业务输出：
  - `type`：固定为 `map`。
  - `data`：上游 `get_scan` 返回的扫描对象原样透传，包括扫描状态、平均排名、前三名覆盖率、领先竞争对手、网格排名、报告链接等由上游实际返回的字段。
  - 不预取其他对象，不补充未由上游返回的字段，也不生成额外 `links`。
- 已知限制：
  - 只读取已经存在的扫描，不创建扫描。
  - 扫描未完成时，是否返回部分结果以及具体状态字段由上游决定；本适配器不轮询、不等待，也不把未完成状态改写为其他对象。
  - 上游 README 未提供 `get_scan` 的完整 JSON Schema。本实现按文档措辞使用参数 `{ id: <scanId> }`，并把成功返回的 `structuredContent` 或文本 JSON 作为对象数据。

## 上游工具与中间转换

| 业务能力 | 上游工具 | 中间转换 |
| --- | --- | --- |
| 读取一个 `map` 扫描 | `get_scan` | 校验引用格式；从 `map=<scanId>` 中提取扫描 ID；调用 `get_scan({ id: scanId })`；若存在 `structuredContent` 则使用它，否则拼接 `content` 中的 `text` 并解析 JSON；校验结果是对象；成功后返回 `{ type: "map", data }`。 |

错误处理：

- 引用不是 `map=<scanId>`：抛出 `OBJECT_INVALID_REF`。
- 上游错误文本包含未授权、禁止访问、API Key 或登录提示：抛出 `OBJECT_AUTH_REQUIRED`。
- 上游错误文本包含未找到、404、未知扫描：抛出 `OBJECT_NOT_FOUND`。
- 其他上游错误、空响应、非 JSON 响应或非对象响应：抛出普通错误，不把错误文本包装成业务对象。

## 未实现的能力及原因

- 不声明搜索能力，不提供 `gateway.search` 引擎：`find_business`、`find_prospects` 需要 API Key，且其中 `find_prospects` 会消耗积分；上游节选未给出它们的完整工具 Schema，也未给出无需凭据即可查询的搜索示例，因此不实现。
- 不实现 `answer`、`review`、`listing` 对象：`get_ai_answers`、`get_review_pace`、`get_prospects` 的响应结构未在节选中给出；其中 `get_prospects` 需要 API Key。没有可验证的读取示例，因此不猜测字段或伪造引用。
- 不实现 `run_scan`、`check_ai_answers`、`check_review_pace`：这些工具会创建任务或消耗积分，不属于只读访问。
- 不实现 `get_pricing`、`get_account`、`list_scans`：不属于本次对外声明的业务对象范围，且账户和扫描列表需要 API Key。

## 部署

网关中只绑定一个私有上游实例：

- 实例名：`pinheat_33a8ca00_scan`
- 上游工具：`get_scan`
- 传输方式：Streamable HTTP，地址 `https://pinheat.com/api/mcp`
- 扩展 `pinheat-33a8ca00` 的 `mcp_sources` 仅包含该实例。

## 凭据要求

- `get_scan` 按上游文档无需 API Key；因此网关绑定未配置 `Authorization` 请求头。
- 如果部署环境需要统一附带鉴权头，可增加 `Authorization: env:PINHEAT_API_KEY`，但这会引入原本不需要的凭据依赖，并可能导致公开扫描在缺少密钥时无法读取。
- 仓库与配置中不包含任何实际凭据。

## 未实测情况

- 本包未在真实网关上执行端到端调用。
- 示例扫描 ID 取自上游 README，未在本次编写中实际请求验证其当前是否仍可读取。
- `get_scan` 的入参名称为 `id`、且返回值位于 `structuredContent` 或 `content[0].text` 的 JSON 中，属于依据上游 README 和常见 MCP 返回形态作出的实现假设；上游未在节选中提供工具 Schema，部署前应以真实响应确认。
- `find_business`、`find_prospects` 等需要凭据的工具未接入，也未验证其实际参数和返回结构。
