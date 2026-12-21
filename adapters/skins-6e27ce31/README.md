# API Skins CS2 饰品适配器（skins-6e27ce31）

## 上游与身份

- 适配器 ID：`skins-6e27ce31`
- 上游 MCP：`com.apiskins/mcp`，名称为 API Skins，版本 `1.0.1`
- 平台：Steam；适配器 ID 只表示本适配器，不等同于上游或平台身份
- 远端地址：`https://api.apiskins.com/mcp`（Streamable HTTP）
- 上游用途：查询 CS2 饰品资料、各市场最低卖单、最高求购、成交摘要和 Steam 库存

## 凭据要求

上游所有工具都要求 API Key。请先在 `https://apiskins.com/api-docs` 使用 Steam 登录并获取密钥，免费计划也可调用全部工具。

网关配置只引用环境变量 `APISKINS_API_KEY`，不包含实际密钥：

```sh
export APISKINS_API_KEY="你的 API Skins 密钥"
```

网关会把该变量填入上游要求的 `X-API-KEY` 请求头。没有凭据时，读取对象会得到 `OBJECT_AUTH_REQUIRED` 或上游错误；不存在无需凭据即可读取的公开示例。

## 部署

将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 的对应片段部署到 ASG 网关即可。`gateway.yaml` 为每个原生工具绑定一个独立 MCP 源，统一使用远端 HTTP 传输，超时 30 秒；不需要安装本地包。

## 可用对象

### product

地址形如：

```text
skins-6e27ce31@product=AK-47%20%7C%20Redline%20(Field-Tested)
```

`market_hash_name` 需做 URL 编码。解析时调用 `get_items`，从返回记录中匹配精确名称，返回该饰品资料，并附价格对象链接。未匹配时返回 `OBJECT_NOT_FOUND`。

### price

地址形如：

```text
skins-6e27ce31@price=AK-47%20%7C%20Redline%20(Field-Tested)
```

一次解析会并行调用 `get_offers`、`get_buy_orders`、`get_sales_summary`，返回三个上游结果组成的聚合价格视图，并附产品对象链接。因此每读取一次价格对象会消耗三次上游请求额度。任一调用失败时整体失败，不会把工具错误当成价格数据。

### inventory

支持两种地址：

```text
skins-6e27ce31@inventory=steamid:76561197960287930
skins-6e27ce31@inventory=tradeurl:https%3A%2F%2Fsteamcommunity.com%2Ftradeoffer%2Fnew%2F%3Fpartner%3D...%26token%3D...
```

- `steamid:` 后必须是 17 位 SteamID64，适用于公开库存。
- `tradeurl:` 后是 URL 编码的 Steam 交易链接，适用于私密库存；适配器会校验 `https`、`steamcommunity.com`、`/tradeoffer/new` 路径以及 `partner`、`token` 参数。
- 交易链接中的 token 属于敏感信息，请勿公开分享包含 `tradeurl:` 的引用。
- 示例 SteamID64 仅展示地址格式，不保证该账户的库存公开或包含 CS2 饰品。

### 未声明的对象

- `order`：上游文档只提供按饰品汇总的最高求购价，没有提供可独立寻址的单笔订单 ID，因此不声明订单对象。
- `api`：属于接口元信息，不是可独立寻址的业务数据，因此不声明对象。

## 搜索

搜索入口 ID 为 `gateway.search:skins-6e27ce31`。它调用 `find_items`，把查询词交给上游做名称匹配，将结果中的精确 `market_hash_name` 转成 `product` 引用，每行只返回名称文本。搜索本身不读取价格，也不会生成无法解析的引用；没有结果时返回成功空列表，上游失败或返回非 JSON 内容时返回 `{ok:false,error:{kind:"api",message}}`。

## 未实测与接口假设

本适配器在交付环境中未联网实测：没有可用的 `APISKINS_API_KEY`，也没有执行上游 MCP 调用。

提供的证据包含工具名称、用途说明、远端地址和鉴权方式，但没有附带上游工具正式的输入、输出 Schema。实现按文档语义采用以下参数约定：

- `find_items`：`{ query }`
- `get_items`、`get_offers`、`get_buy_orders`、`get_sales_summary`：`{ items: [market_hash_name] }`
- `get_inventory`：`{ steamid }` 或 `{ trade_url }`

结果解析优先读取 MCP 的 `structuredContent`，否则解析文本内容中的 JSON；对列表与按键值组织的返回做了有限兼容，但不会猜测上游字段结构。如果实际上游的入参名或返回格式与上述约定不同，需要在获得真实 Schema 或一次实际响应后调整 `index.mjs`。
