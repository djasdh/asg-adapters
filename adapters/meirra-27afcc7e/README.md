# meirra-27afcc7e（Meirra API）

## 上游与身份

- 适配器身份：`meirra-27afcc7e`；上游平台为 Meirra（API 站点 `api.meirra.com`）。
- 上游 MCP：`com.meirra/api`，版本 `1.11.0`，README 与包信息见 `https://github.com/MeirraTeam/meirra-mcp`。
- 上游地址：`https://api.meirra.com/mcp`，传输方式为 Streamable HTTP。
- 本适配器只读、只绑定免费只读工具：`get_account`、`get_job`、`list_jobs`。

## 可寻址对象

| 对象 | 引用 | 上游工具 | 说明 |
| --- | --- | --- | --- |
| `account` | `meirra-27afcc7e@account` | `get_account` | 预付 API 钱包余额及累计充值、消费（便士） |
| `job` | `meirra-27afcc7e@job=<uuid>` | `get_job` | 单个异步作业的状态与结果，`jobId` 为 UUID |
| `jobs` | `meirra-27afcc7e@jobs`、`meirra-27afcc7e@jobs?offset=20` | `list_jobs` | 账户作业集合，最新在前，每页 20 条，`links.next/prev` 翻页 |

`jobs` 返回的条目会转换为可独立解析的 `meirra-27afcc7e@job=<uuid>` 引用，不依赖先前的查询或会话。

## 凭据要求

- 所有上游工具（包括上述免费只读工具）都要求 Meirra API Key；注册表的远程连接要求 `Authorization: Bearer {api_key}`，官方说明同时支持 `x-api-key: {api_key}`。
- 本部署使用 `x-api-key: "env:MEIRRA_API_KEY"`，密钥由运行环境变量 `MEIRRA_API_KEY` 提供，内容为在 `https://www.meirra.com/developers` 创建的 API Key，配置中不写入实际密钥。
- 无密钥或密钥无效时，适配器将上游鉴权错误映射为 `OBJECT_AUTH_REQUIRED`；因此三个对象虽然在计费上免费，仍需凭据才能读取。

## 部署

将 `gateway.yaml` 片段并入网关配置，并设置环境变量 `MEIRRA_API_KEY`。三个上游工具分别绑定为 `meirra_get_account`、`meirra_get_job`、`meirra_list_jobs`，统一登记在扩展 `meirra-27afcc7e` 的 `mcp_sources` 下；解析器通过 `ctx.mcp.call` 调用这些实例。若网关不识别自定义 `x-api-key` 头的 `env:` 占位，可改用 `Authorization: "Bearer env:MEIRRA_API_KEY"`（需确认该网关支持在占位符前附带 `Bearer ` 前缀）。

## 能力边界

- 未提供公开搜索能力：`search_docs` 是文档检索且证据未给出参数结构；`check_serp` 为计费操作，均未适配。
- 未绑定任何写操作或计费操作（`run_seo_report`、`run_site_audit`、`cancel_job`、`verify_email`、`check_serp`）；本适配器不能新建作业，只能读取已有作业及其列表。
- 因未绑定写操作，`job` 对象只能读取已存在的 `jobId`；不存在的作业会由上游报错并映射为 `OBJECT_NOT_FOUND`。
- 未适配证据中仅给出名称、缺少参数结构的 `list_event_types`、`get_availability`、`list_bookings`。

## 未实测情况

- 本次交付未在真实 Meirra 服务上联调：没有可用 API Key，未进行在线调用验证。
- 上游 `get_job`、`list_jobs` 的成功响应 JSON 结构未在证据中完整给出。实现统一优先读取 MCP `structuredContent`，否则解析文本内容；`list_jobs` 兼容 `items`、`jobs`、`results`、`data` 四种数组字段名，并优先使用数值型 `total` 判断是否还有下一页，否则以是否返回满页 20 条判断。若真实字段命名不同，需按实际响应调整 `listOf`。
- 错误码映射依据错误文本中的关键字推断（鉴权类、404/未找到类），未经真实错误响应校验。
- 所有上游响应均按只读使用；`get_account` 等工具声明为免费且幂等，但“免费”与计费行为以 Meirra 官方说明为准。
