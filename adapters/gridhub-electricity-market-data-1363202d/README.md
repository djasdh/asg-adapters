# GridHub 电力市场数据适配器

适配器 ID：`gridhub-electricity-market-data-1363202d`。

## 上游

- 上游 MCP：GridHub Electricity Market Data（`io.github.jalcodev/gridhub`）
- 地址：`https://api.grid-hub.app/mcp`
- 协议：Streamable HTTP，无状态；上游文档说明 MCP 层本身不额外增加限流。
- 上游工具名：`get_map_snapshot`
- 仓库版本：`1.0.2`
- 数据范围：25 个电网区域的当前价格、需求等头条数据；碳强度覆盖以 GB 为主。具体许可见每条上游响应中的 `license` 与 `attribution`。

## 适配内容

只绑定并使用上游的 `get_map_snapshot` 工具，不调用任何写操作。该工具被文档描述为一次返回所有 25 个区域的头条数值，因此适配器以空参数调用它。

提供两个可独立寻址的对象：

- `carbon=<zone_id>`：从该区域快照中提取名称含 carbon、CO2、intensity、emission 等字样的读数。
- `price=<zone_id>`：从该区域快照中提取名称含 price、cost、tariff、clearing、spot、lmp 等字样的读数。

区域代码匹配不区分大小写和标点。`gb` 额外映射到快照中名称为 Great Britain、United Kingdom 或代码为 GB/GBR/UK 的区域。示例 `carbon=gb` 与 `price=gb` 使用公开文档明确覆盖的 GB 区域；若实际快照中的区域代码不同，搜索返回的引用会携带上游区域代码。

另提供搜索入口 `gateway.search:gridhub-electricity-market-data-1363202d`。它在当前全区域快照上按区域代码、名称及快照字段做包含匹配，并返回 `price=<区域代码>` 引用。搜索结果文本是一行化的区域名称、代码和当前快照摘要。

## 部署配置

使用随附的 `gateway.yaml` 片段：

- `gridhub_get_map_snapshot` 绑定上游工具 `get_map_snapshot`。
- 传输为远程 HTTP：`https://api.grid-hub.app/mcp`。
- 适配器只声明这一个上游来源。

## 凭据要求

无需凭据即可读取。上游文档说明不发送 `Authorization` 时进入 Sample mode，工具仍返回真实当前数据，但内容会被截断，历史数据最多 50 行；本适配器只使用当前快照工具。

随附配置有意不发送认证头，以保证无凭据示例可以工作。若需要完整数据，可在自己的网关配置副本中为该来源增加：

```yaml
headers:
  Authorization: "env:GRIDHUB_API_KEY"
```

并把环境变量 `GRIDHUB_API_KEY` 设置为完整的 `Bearer ghk_...` 值。该密钥由上游免费申请；不要写入仓库或适配器。未设置密钥时不要启用该头部。

## 未实测与限制

- 本文件未连接真实上游进行实测；证据只包含工具名称与说明，没有提供 `get_map_snapshot` 的输入输出 JSON Schema。
- 为避免猜测参数，适配器没有封装 `get_zone_brief`、`get_latest`、`get_history`、`list_zones`、`get_status`；它们需要哪些参数、如何分页或如何表示指标均未在材料中给出。
- 快照解析器兼容常见的数组容器、区域映射对象、`structuredContent` 以及文本 JSON；如果上游实际字段命名完全不同，可能无法提取指标并返回 `OBJECT_NOT_FOUND`。
- 指标提取按字段名匹配，属于保守的数据定位方式；它不会生成缺失的碳强度或电价数据，也不会修改上游数值。
- 搜索仅在单次快照响应内做客户端过滤，不实现上游未文档化的过滤、排序或分页参数。
- 未实现 x402 按次付费流程；需要该方式时应由上游密钥或支付集成处理。
