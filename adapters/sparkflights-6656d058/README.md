# Sparkflights 单源适配器（sparkflights-6656d058）

## 上游

- 名称：Sparkflights
- 仓库：`Sparkflights-com/sparkflights-mcp`
- 上游版本：`1.1.3`
- 材料记录的提交：`a0898b9cdea01ef184002f1186e5f8b35fe3dd55`
- MCP 地址：`https://www.sparkflights.com/mcp/search`
- 传输方式：Streamable HTTP，托管服务，无需本地安装。材料说明旧地址 `https://www.sparkflights.com/mcp` 会重定向到 `/mcp/search`。
- 材料列出的工具：`search_deals`、`get_deal`、`get_fare_trends` 为读取工具；`watch_route` 会写入账号，属于写操作。

## 部署方式

`gateway.yaml` 直接连接托管 MCP 地址，并把网关源 `sparkflights_search_deals` 绑定到上游工具 `search_deals`。该源设置了 `adapter_only: true`，由 `sparkflights-6656d058` 适配器在 `extensions.sparkflights-6656d058.mcp_sources` 中引用。超时为 30 秒。

部署时加载 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 即可，不需要安装 npm 包或额外脚本。

## 凭据要求

- 材料说明搜索公开票价不需要账号；本适配器只调用只读的 `search_deals`，因此 `gateway.yaml` 没有配置认证头或密钥。
- 材料说明保存航线关注（`watch_route`）需要 Google 或 Microsoft 登录，本适配器不调用该工具，也不提供写能力。
- 如果未来部署平台要求为上游请求增加认证，只能在 `gateway.yaml` 中使用 `env:变量名` 占位并在运行环境注入，不要把实际凭据写进仓库或本文件。

## 对象与行为

### `route`

地址格式：`sparkflights-6656d058@route=<出发地>~<目的地>`。

示例：

- `sparkflights-6656d058@route=New%20York~London`
- `sparkflights-6656d058@route=JFK~LHR`

`resolve` 每次都会独立冷启动：调用网关源 `sparkflights_search_deals`（上游工具 `search_deals`，参数为 `{}`），解析上游返回的优惠数组，再把地址中的出发地和目的地作为不区分大小写的关键词，在每条优惠的 JSON 文本中同时匹配。匹配成功后返回 `route` 对象，`data` 包含 `origin`、`destination` 以及上游原始优惠记录 `fares`。没有匹配时抛出 `OBJECT_NOT_FOUND`。

只选择 `route` 作为独立对象，是因为现有材料能确认“城市/机场 → 航班优惠”这一层业务含义。单条优惠的稳定标识和 `get_deal` 参数格式没有给出，票价也依附于具体优惠，因此没有把 `flight` 或 `price` 做成缺少可靠抓取路径的空壳对象。

### 搜索

搜索入口为 `gateway.search:sparkflights-6656d058`。查询词需要同时给出出发地和目的地，支持 `~`、`->`、`→` 或英文 `to` 分隔，例如：

- `New York~London`
- `JFK to LHR`

搜索会实际读取上游，只返回一个航线级结果，其 `ref` 可直接交给 `resolve`。返回文本为单行，包含匹配到的优惠数量和首条优惠的 JSON 摘要。

## 未实测与限制

- 材料节选只包含工具名称和文字说明，没有给出 `search_deals`、`get_deal`、`get_fare_trends` 的输入 Schema。为避免猜测参数名，本适配器只调用无参数的 `search_deals({})`；没有映射按月份、舱位、地区或最高价筛选，也没有实现 `get_deal` 和 `get_fare_trends`。
- 未进行联网实测，因此不能确认线上 `search_deals` 是否接受空参数、默认返回多少条、是否分页，以及默认排序。若上游要求必填参数或返回结构不在 `deals`、`results`、`items`、`fares`、`data` 这些数组字段中，适配器会报 `UPSTREAM_ERROR`。
- 示例地址中的 `New York~London` 来自材料中的查询示例，`JFK~LHR` 来自材料对机场代码的说明；两者都未在本次编写中实际验证能否命中当前优惠。没有匹配时会返回 `OBJECT_NOT_FOUND`，不表示一定没有航班。
- 航线匹配依赖优惠记录中出现的城市名或机场代码文本；若上游只返回与地址不同的别名或代码，可能匹配不到；反过来，若关键词出现在无关字段中，也可能多匹配。
- 票价可能在上游最近一次核价后变化；空结果只表示 Sparkflights 当时没有匹配的优惠，不代表没有航班。本适配器不售票、不支付、不调用任何写入工具。
