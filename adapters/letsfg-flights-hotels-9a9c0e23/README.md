# LetsFG 航班与酒店只读适配器（`letsfg-flights-hotels-9a9c0e23`）

本适配器把 LetsFG 的航班搜索、酒店城市解析和酒店搜索封装成两个可寻址业务对象，并额外提供一个航班搜索运行时。所有上游访问都只经过 `ctx.mcp.call`，只调用只读工具；不提供订票、订房、取消、支付、账户修改等写操作。

## 业务输入与输出

### 1. `flight_search`：读取一次航班报价

地址格式：

```text
letsfg-flights-hotels-9a9c0e23@flight_search=o=<出发IATA>&d=<到达IATA>&date=<YYYY-MM-DD>[&ret=<YYYY-MM-DD>][&adults=1][&children=0][&currency=EUR][&cabin=M][&id=<报价ID>]
```

输入说明：

- `o`、`d`：三位 IATA 代码，例如 `GDN`、`BER`。适配器不负责把城市名解析成 IATA，因此调用方直接提供 IATA。
- `date`：出发日期。
- `ret`：可选返程日期；省略表示单程。
- `adults`、`children`：可选人数，默认 `1`、`0`。
- `currency`：可选三位货币代码，默认 `EUR`。
- `cabin`：可选舱位，只支持 `M`、`W`、`C`、`F`。
- `id`：可选。来自搜索运行时返回的报价引用；提供时，适配器重新执行同一查询并只返回该 ID 对应的报价。

上游调用：`search_flights`。

参数转换：`o`、`d`、`date` 等解析为上游的 `origin`、`destination`、`date_from`、`return_from`、`adults`、`children`、`currency`、`cabin_class`、`max_results`。读取对象时 `max_results` 固定为 `50`，以便在报价列表中定位指定 `id`。

输出为 `{ type: "flight_search", data: ... }`：

- `data.query`：规范化后的查询条件。
- `data.search_id`：上游搜索 ID，可能为空。
- `data.origin`、`data.destination`、`data.currency`、`data.total_results`、`data.pricing_note`、`data.search_params`：上游搜索元数据。
- `data.offers`：上游返回的完整报价数组。未指定 `id` 时返回本次搜索的全部报价。
- `data.selected_offer_id`、`data.offer`：仅在地址带 `id` 时出现，此时 `offers` 只包含该报价。

如果指定了 `id` 但当前搜索结果中找不到对应报价，抛出 `OBJECT_NOT_FOUND`。报价有效期约为 15 分钟，过期后重新搜索可能无法找回同一个报价。

### 2. `hotel_search`：读取一次酒店报价

地址格式：

```text
letsfg-flights-hotels-9a9c0e23@hotel_search=city=<城市名>&checkin=<YYYY-MM-DD>&checkout=<YYYY-MM-DD>[&adults=2][&children=0][&child_ages=<逗号分隔年龄>][&nationality=PL][&currency=USD][&limit=40]
```

输入说明：

- `city`：城市名，例如 `Warsaw`；城市名中的空格、非 ASCII 字符应做 URL 编码。
- `checkin`、`checkout`：入住和退房日期，退房必须晚于入住。
- `adults`、`children`：默认 `2`、`0`。
- `child_ages`：可选逗号分隔年龄列表，每个年龄为 `0` 到 `17`。
- `nationality`：可选两位国家代码，默认 `PL`。
- `currency`：可选三位货币代码，默认 `USD`。
- `limit`：可选返回酒店数量上限，默认 `40`。

中间转换由 `index.mjs` 完成，调用方不需要先取城市 ID：

1. 调用 `resolve_hotel_city`，参数为 `{ query: city }`。
2. 从返回数组或 `{ results: [...] }` 中读取城市候选；优先选择规范化名称完全匹配的唯一候选。只有一条候选时直接使用；否则若无法唯一确定，抛出 `OBJECT_INVALID_REF`，不会擅自取第一项。
3. 把选中候选的 `Id` 和 `Name` 映射为 `search_hotels` 的 `city_id` 和 `city_name`。
4. 调用 `search_hotels`，同时传递日期、人数、儿童年龄、国籍、币种、数量和 `with_images: true`。

输出为 `{ type: "hotel_search", data: ... }`：

- `data.query`：规范化后的查询条件。
- `data.city`：实际选中的 `{ id, name }`。
- `data.session_id`、`data.currency`、`data.supplier_currency`、`data.markup_rate`、`data.fx_rate`、`data.fx_as_of`、`data.count`、`data.terms`、`data.caveats`：上游搜索元数据。
- `data.hotels`：上游返回的酒店及报价数组，酒店和房价作为该专用对象的内嵌数据返回。

### 3. 搜索运行时 `gateway.search:letsfg-flights-hotels-9a9c0e23`

查询格式：

```text
[flight|航班|机票] <出发IATA> <到达IATA> <YYYY-MM-DD> [返程YYYY-MM-DD]
```

例如：

```text
GDN BER 2027-03-03
LON BCN 2027-04-01 2027-04-05
```

运行时行为：

- 使用 `options.recallLimit` 限制返回数量，内部范围限制为 1 到 50。
- 调用上游 `search_flights`，把每条带 `id` 的报价转换成一行文本和可直接解析的 `flight_search` 引用。
- 返回 `{ ok: true, latencyMs, results: [{ ref, text }] }`。
- 上游失败或参数不合法时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

## 上游工具绑定与超时

| gateway 源键 | 上游工具 | 用途 | 超时 |
|---|---|---|---|
| `letsfg_search_flights` | `search_flights` | 航班报价搜索及指定报价读取 | 240000 ms |
| `letsfg_resolve_hotel_city` | `resolve_hotel_city` | 城市名到供应商城市 ID 的转换 | 60000 ms |
| `letsfg_search_hotels` | `search_hotels` | 酒店报价搜索 | 300000 ms |

三个源都用 `npx -y letsfg-mcp@2026.5.77` 以 stdio 启动，均为 `adapter_only: true`。航班搜索内部可能轮询等待搜索结果及晚到报价合并，因此超时设置较长；酒店搜索本身也可能持续数分钟。

## 错误与引用

- 地址格式错误、参数不合法、城市匹配不唯一：`OBJECT_INVALID_REF`。
- 指定报价不在当前搜索结果中、城市无结果：`OBJECT_NOT_FOUND`。
- 上游需要登录或凭据无效、额度或支付条件不满足、上游返回 `isError` 或错误对象：抛出带上游原因的错误。
- `examples` 中的引用均为可直接解析的格式示例；能否返回报价取决于凭据、日期、航线和实时库存。

## 部署与凭据要求

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 部署到 ASG 扩展目录。
2. 宿主机需能执行 `npx`，Node.js 18 及以上版本可用，并能访问 `letsfg.co` 及 npm。
3. `gateway.yaml` 只使用环境变量占位，不包含实际凭据。需要由运行环境提供以下至少一个变量：
   - `LETSFG_BEARER_TOKEN`：通过 LetsFG 连接流程获得的持有者令牌，可搜索航班和酒店并可用于预订流程；本适配器只使用其只读能力。
   - `LETSFG_API_KEY`：LetsFG Developer API 密钥，可访问航班和酒店接口；具体可用范围受账户额度和已连接支付方式限制。
4. 上游会把 Bearer 令牌优先于 API Key 用于请求头；如果两个变量同时存在，实际生效的是 Bearer 令牌。
5. 酒店搜索需要账户已连接支付方式，并且上游按规则计量：自上次酒店预订起前 1,000 次酒店搜索免费，之后按每 1,000 次 5 美元计费；未连接支付方式、余额不足或超出限制时，上游会返回错误。酒店城市解析本身不计量。
6. 上层网关调用 `ctx.mcp.call` 时使用的工具名是 `gateway.yaml` 中的源键，而不是上游原名。

## 未实测情况

- 编写环境没有可用的 LetsFG 凭据和网络访问，因此没有执行真实上游调用，也没有声称任何示例已经实测成功。
- 所有 LetsFG 搜索和酒店读取都要求凭据；未发现可无凭据直接读取的业务对象，因此无法提供“无凭据可成功读取”的实测示例。
- 酒店读取依赖已连接支付方式，且可能产生计量费用，未进行实账户验证；城市解析结果按数组或 `{ results: [...] }` 两种已见形式解析，若上游改为其他包装形式需要调整。
- 上游 `search_flights` 的返回被按包含 `offers` 数组的完整结果解析；如果实际部署使用不同的响应模式或字段包装，需要按上游实际响应调整解析。
- 指定的报价 ID 需要重新搜索后匹配，库存和价格变化、报价过期或结果超过 `max_results` 上限时可能返回 `OBJECT_NOT_FOUND`。
- 工具名、参数名和包版本依据仓库中的 MCP 服务端源码及文档；上游升级后若修改工具名、参数或包版本，应同步更新 `gateway.yaml` 和解析逻辑。
