# InferIndex 单源适配器

适配器 ID：`inferindex-7da44f95`。本适配器把 InferIndex 的模型比价数据映射为只读业务对象，平台身份与适配器身份分开：上游平台是 InferIndex，适配器地址命名空间是 `inferindex-7da44f95@`。

## 上游与地址

- 官网：https://inferindex.dev/
- MCP 地址：`https://mcp.inferindex.dev/mcp`（Streamable HTTP）
- 数据说明：按模型汇总 70 多个价格来源，返回最低价、供应商报价、报价来源和促销标记；公开 REST 示例中的模型查询为 `deepseek/deepseek-v3.2`。

对象地址示例：

- 模型：`inferindex-7da44f95@model=deepseek%2Fdeepseek-v3.2`
- 报价：`inferindex-7da44f95@price=deepseek%2Fdeepseek-v3.2|GMICloud|openrouter`

报价地址由“模型 + 供应商 + via”定位；`via` 为 `direct` 或聚合器标识。模型对象返回当前最低价和全部报价，`links.cheapest` 指向最低价报价；报价对象的 `links.model` 指回模型。搜索结果直接返回各供应商报价引用，文本保持单行。

## 部署

将 `gateway.yaml` 合并到网关配置。只需要一个上游工具绑定 `inferindex_7da44f95_cheapest`，供对象解析和搜索共用。无需本地进程或额外依赖，网关通过远端 HTTP 调用 MCP 服务。

## 凭据要求

公开读取不要求配置凭据，因此配置中没有认证请求头。InferIndex 的公开 REST 服务支持可选的免费 API Key 以提高限流额度，但本适配器只通过 MCP 调用，不配置该凭据。若上游将来改为需要鉴权，应使用 `env:NAME` 形式注入请求头，不要把密钥写入仓库。

## 未实测与上线前核对

- 本适配器未在真实网络环境中实测；给出的 `deepseek/deepseek-v3.2` 来自公开文档示例，价格和供应商会变化。
- 材料只提供了 MCP 地址、服务描述和 REST `/cheapest` 响应示例，没有提供 MCP 的 `tools/list` 清单。本实现按 `/cheapest` 的语义绑定工具 `get_cheapest`，入参为 `{ model }`，并解析响应中的 `model`、`cheapest`、`offers`、`hidden_tiers`、`other_matches`。上线前必须用实际 MCP 工具清单核对该工具名、参数名和错误格式；若不一致，需要调整 `gateway.yaml` 的 `tool` 或 `index.mjs` 的入参。
- 搜索把用户输入直接作为模型查询交给上游，因此适合使用确切模型 ID；上游是否对非 ID 文本做模糊匹配未在材料中确认。
- 未实现 `api` 类型对象：材料没有给出可按供应商或聚合器独立查询的 MCP 工具，无法在不猜测接口的情况下提供可冷启动定位的对象。
