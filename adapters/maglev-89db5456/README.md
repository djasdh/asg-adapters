# Maglev 工具目录适配器（maglev-89db5456）

## 上游与地址

- 上游项目：<https://github.com/aylon-platform/maglev-mcp>（版本 `1.0.1`，修订 `9b8118ab7330c9dece2aeb046c54cdcbae4697be`）
- 上游服务：Maglev，官网 <https://maglev.sh>
- MCP 地址：`https://app.maglev.sh/mcp`（Streamable HTTP）
- 本适配器仅绑定上游文档明确列出的 `find_tools`，不绑定、不调用 `run_tool`、`report_issue` 或任何付费工具。

## 交付内容

- 对象 `tool`：Maglev 工具目录中的工具元数据，例如 `maglev-89db5456@tool=find_tools`。
- 搜索能力 `gateway.search:maglev-89db5456`：按任务描述检索工具目录，结果引用格式为 `maglev-89db5456@tool=<工具名称>`。
- 所有调用均只读，且只调用免费的 `find_tools`；不会产生 Maglev 余额扣费，也不会创建、修改或删除任何数据。

## 部署

1. 网关需支持 HTTP MCP 传输和 `env:` 请求头注入。
2. 将 `gateway.yaml` 中的 `maglev_find_tools` 源与 `maglev-89db5456` 扩展片段并入 ASG 网关配置。
3. 配置环境变量 `MAGLEV_AUTHORIZATION`，其值必须包含 `Bearer ` 前缀，例如 `Bearer <Maglev API Key>`。这里不提供真实凭据。
4. `index.mjs` 通过 `ctx.mcp.call('maglev_find_tools', ...)` 访问上游，不直接发起网络请求。

## 凭据要求

- Maglev 需要登录。上游支持 OAuth 2.1 浏览器授权，也支持 API Key。
- 本适配器的网关传输只支持通过 `Authorization` 请求头传递 API Key，不支持在无头网关中完成浏览器 OAuth 流程。
- 未配置、过期或无效凭据时，`resolve` 会抛出 `OBJECT_AUTH_REQUIRED`；搜索会返回 `ok: false` 并附带原因。
- 凭据由使用者在部署环境中提供，本交付不包含任何实际 Key 或 Token。

## 对象范围与未实现部分

- 上游材料只给出了 `find_tools`、`run_tool`、`report_issue` 的用途，没有给出 `company`、`crypto`、`filing`、`stock` 对应的具体上游工具名称、参数 Schema 或返回结构。
- 因此没有猜测或伪造公司、加密货币、 filing、股票对象，也没有用目录工具冒充这些业务数据。
- 当前可验证的能力是检索并定位 Maglev 工具目录条目；若后续提供具体 provider 工具的 Schema，可在不改变目录对象的前提下增加对应对象。

## 未实测与已知限制

- 未使用真实账号、API Key 或浏览器 OAuth 进行端到端实测。
- `find_tools` 文档未给出精确的响应字段布局；实现兼容 `structuredContent` 和文本 JSON，并识别 `tools`、`results`、`items` 数组或单个工具对象。如果实际响应结构不同，会明确报“响应格式无法识别”，不会返回空壳对象。
- 工具名称兼容 `name` 或 `tool` 字段，并统一输出 `name`；其余字段原样保留。
- 目录搜索和冷启动 `resolve` 都依赖 `find_tools` 对精确工具名的召回。若上游未召回该名称，`resolve` 返回 `OBJECT_NOT_FOUND`。
- 搜索结果的正文为单行摘要，包含名称、说明和可识别的价格字段，最多截断到 500 字符。
