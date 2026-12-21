# VPN Scouting 价格与续费适配器

## 上游

- 上游服务：VPN Scouting — VPN Prices, Renewals, 14-Eyes & Port Forwarding
- 仓库：`vpsscouter/vpnscouting-mcp`
- MCP 端点：`https://vpnscouting.com/mcp`
- 协议：Streamable HTTP MCP
- 数据许可：VPN 价格数据为 CC BY 4.0，署名 `VPN Scouting (vpnscouting.com)`。

## 提供的对象与搜索

- `vpn-scouting-vpn-prices-renewals-14-99c0ac87@provider=<slug>`：调用上游 `get_provider`，读取单个 VPN 服务商的详情，例如 `nordvpn`、`proton-vpn`。provider 返回的 `links.providers` 指向全部服务商集合。
- `vpn-scouting-vpn-prices-renewals-14-99c0ac87@providers`：调用上游 `list_providers`，返回 `collection`，每行是指向具体 provider 的引用，不生成不可解析的 ID。
- `vpn-scouting-vpn-prices-renewals-14-99c0ac87@price_index`：调用上游 `vpn_price_index`，读取各计费周期中位价格与续费涨幅统计。
- 搜索 `gateway.search:vpn-scouting-vpn-prices-renewals-14-99c0ac87`：读取 `list_providers`，按查询词筛选服务商记录，返回 provider 引用及单行文本。搜索范围是服务商列表中实际存在的字段，不调用未提供参数 Schema 的 `search_vpn_plans`。

搜索示例：`NordVPN`、`Proton VPN`、`Surfshark`。

## 地址与部署

网关片段将三个原生 MCP 工具分别绑定为独立 MCP source，并统一由本适配器调用：

- `vpn_scouting_14_list_providers` → `list_providers`
- `vpn_scouting_14_get_provider` → `get_provider`
- `vpn_scouting_14_price_index` → `vpn_price_index`

三个 source 均直接连接远端 `https://vpnscouting.com/mcp`，`adapter_only: true`，超时 30 秒。将 `gateway.yaml` 片段合并到网关配置并重启后即可使用；不需要本地安装 npm 包。上游另提供 `npx -y @vpnscouting/mcp` stdio 桥接方式，但本片段采用其文档推荐的远端 HTTP 方式。

## 凭据要求

上游公开说明为“无需 API key 或注册”，因此网关片段未配置认证头或任何密钥。若上游未来启用鉴权，只能通过 `env:NAME` 形式注入，不应在配置中写入实际凭据；未授权时适配器会抛出 `OBJECT_AUTH_REQUIRED`。

## 未实测与实现假设

- 本次交付未连接上游进行实测，也未执行搜索或对象解析。
- 依据已知工具清单和 CLI 示例，`get_provider` 按 `{ slug }` 调用；若上游实际参数名不同，需要调整 `index.mjs` 中的调用参数。
- 列表解析兼容直接数组、`providers` 数组和 `items` 数组三种包装；服务商记录必须有符合 `slug` 格式的字符串字段。若实际响应为其他包装或字段，需要按真实 Schema 调整。
- 优先读取 `structuredContent`，缺失时解析文本内容中的 JSON；非 JSON 文本会被视为读取失败，而不是伪造数据。
- provider 详情保留上游返回的完整对象，不假设未在材料中给出的字段名；价格指数与集合同样只做结构校验和引用化简。
- 未绑定 `search_vpn_plans`、`compare_providers`、`recommend_vpn_for_use_case`，因为材料未提供这些工具的参数 Schema，避免猜测调用方式。
