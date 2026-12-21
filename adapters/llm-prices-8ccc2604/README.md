# llm-prices-8ccc2604

## 上游与地址

- 上游：`io.github.redwoo/llm-api-prices`（仓库 `redwoo/llm-api-prices-mcp`）
- MCP 地址：`https://llmapiprice.com/mcp`
- 传输：Streamable HTTP
- 适配器 ID：`llm-prices-8ccc2604`
- 数据站点：`https://llmapiprice.com`

本适配器只读，仅通过 `ctx.mcp.call` 访问上游。当前版本只绑定 `get_model_offers`，因为材料中只有该工具的调用参数 `model_key` 和示例模型键有明确证据。

## 对象与能力

| 对象 | 地址格式 | 说明 |
|---|---|---|
| `model` | `llm-prices-8ccc2604@model=<model_key>` | 读取官方价格及最多 10 条可信中转报价 |

可冷启动示例：

```text
llm-prices-8ccc2604@model=deepseek-v4.1-flash-1017
```

解析时要求 `model=` 后是非空且不含空白或等号的模型键。适配器将该键作为 `model_key` 传入上游，检查工具错误与响应是否为对象，然后原样返回结构化数据。示例模型键来自上游 README，未在生成阶段联网验证。

## 部署

需要可访问 `https://llmapiprice.com/mcp` 的出站 HTTPS 网络。将 `index.mjs` 放到 ASG 扩展入口位置，并合并 `gateway.yaml` 中的配置。网关会为 `llm_prices_8ccc2604_get_model_offers` 启动远端 MCP 客户端，并仅向 `llm-prices-8ccc2604` 扩展开放该绑定。

`gateway.yaml` 中的 `search.sources` 是网关的 MCP 来源配置位置，不代表本适配器提供搜索能力。

## 凭据要求

无需登录、API Key 或其他凭据；`gateway.yaml` 未设置鉴权请求头，也不包含任何实际凭据。

上游站点注明：数据可用于非商业用途，但需保留可见链接及检索日期；商业用途需获得书面许可。使用方应自行遵守 `https://llmapiprice.com/api#licence`。

## 未实测与范围限制

- 生成阶段未联网调用上游，因此未实测端点可用性、实际响应字段、错误文本及超时表现。
- 适配器仅校验响应为对象；`model` 的 Schema 保持开放，未臆造官方价格或报价的字段名。
- 未提供搜索能力：材料没有给出 `search_models` 的参数路径与结果结构。
- 未绑定 `get_best_by_job`、`estimate_cost`、`get_price_changes`，因为缺少参数 Schema；未绑定 `submit_feedback`，因为它是写操作。
- 未发现可独立寻址的 `api`、`price`、`music-track` 对象证据，因此未声明。
