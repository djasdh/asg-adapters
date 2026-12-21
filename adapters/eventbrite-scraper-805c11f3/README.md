# Eventbrite 活动适配器（Apify Eventbrite Scraper）

## 上游与地址

- 适配器 ID：`eventbrite-scraper-805c11f3`
- 上游 MCP 服务：`io.github.sumitrmardy/eventbrite-scraper`，显示名 `Eventbrite Scraper`，版本 `1.0.0`
- 远端地址：`https://mcp.apify.com/?tools=sumitr_mardy/eventbrite-scraper`
- 上游工具：`sumitr_mardy--eventbrite-scraper`
- 网关源键：`eventbrite_scraper_805c11f3_actor`

上游描述说明该工具从 Eventbrite 搜索 URL 抓取活动，返回日期、场馆、票务价格、主办方及网站等信息。适配器只调用上述 actor 工具，不调用其他 Apify 工具，也不执行写操作。

## 部署

将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明作为扩展文件部署。把 `gateway.yaml` 中的 `search.sources` 和 `extensions` 片段合并到网关配置即可。超时设置为 10 分钟，以容纳 Apify actor 运行时间；可按实际网关限制调整。

## 凭据要求

- 上游注册信息把 `Authorization` 标为可选，面向支持 OAuth 交互登录的客户端。
- 本适配器使用静态服务端配置，不实现 OAuth 登录流程，因此需要 Apify API token。
- `gateway.yaml` 使用 `Authorization: "env:APIFY_TOKEN"`。按 `env:` 占位符替换整个请求头值的语义，应将环境变量 `APIFY_TOKEN` 设为含前缀的完整值：`Bearer <Apify API token>`。不要把真实 token 写入仓库或网关文件。
- 缺少或无效凭据时，对象读取会抛出 `OBJECT_AUTH_REQUIRED`，搜索返回 `{ ok: false, error: { kind: "auth" } }`。

## 对象与地址

所有 ref 均为 `eventbrite-scraper-805c11f3@<对象类型>=<参数>`。活动 ID 和搜索页 URL 都经过 `encodeURIComponent`，定位信息完全包含在 ref 中，不依赖先前的搜索、会话或工具列表。

- `event`：`event=<活动ID>;<搜索页URL>`。返回上游活动记录原始字段。`links` 包含 `venue`，以及按序号命名的 `price_1`、`ticket_1` 等关联。
- `venue`：`venue=<活动ID>;<搜索页URL>`。从对应活动提取场馆；`links.event` 指回活动。
- `price`：`price=<活动ID>;<搜索页URL>;<票档稳定ID或空>;<序号>`。读取活动下的价格/票档项；若有稳定 ID（`id`、`priceId`、`sku` 等）则按 ID 定位，否则按序号定位。`links.event` 指回活动。
- `ticket`：`ticket=<活动ID>;<搜索页URL>;<票券稳定ID或空>;<序号>`。读取活动下的票券/票种项；定位规则同上。`links.event` 指回活动。

票档和票券优先读取各自的数组字段；如果上游只给出其中一种票务数组，两者会以该票务数组作为数据来源。manifest 中的示例 ref 仅展示格式，不代表当前真实存在的活动或票档。

## 搜索

搜索入口为 `gateway.search:eventbrite-scraper-805c11f3`。`query` 必须是 Eventbrite 搜索页 URL，例如 `https://www.eventbrite.com/d/online/technology/`，不会把自由关键词猜造成搜索 URL。搜索调用 actor 后返回单行活动摘要和 `event` ref；`options.recallLimit` 在本地截断结果，默认 10，最大 100。上游分页未暴露，结果数量受 actor 默认返回量限制。

## 冷启动与限制

- 对象解析会从 ref 中恢复活动 ID 和原始搜索页 URL，重新运行 actor，再按活动 ID 过滤。该方式是冷启动可用的，但会消耗一次 actor 运行；若活动已不在原搜索结果中，会返回 `OBJECT_NOT_FOUND`。
- 所有上游错误都会转成异常或搜索失败结果，不会把错误文本当作对象，也不会补造字段或 ID。

## 未实测与待核对

- 未使用真实 Apify token 对上游进行在线实测。
- 输入材料只给出了注册信息和能力描述，没有给出该 actor 的 MCP 工具 `inputSchema` 与输出 Schema。工具名 `sumitr_mardy--eventbrite-scraper` 按 Apify 把 actor 全名中的 `/` 转为 `--` 的命名约定填写；输入仅发送 `searchUrls` 数组，这是依据“从搜索 URL 抓取”的描述和常见 actor 输入字段作出的最小假设。
- 输出解析兼容 `structuredContent` 或 JSON 文本中的 `items`、`datasetItems`、`results`、`events`、`data` 容器，并对常见字段名做兼容读取。若真实工具名、输入字段、输出容器或字段名不同，需要依据实际 `tools/list`、actor 输入 Schema 和样本输出调整 `gateway.yaml` 的 `tool` 及 `index.mjs` 的解析逻辑；在核对前不应视为已通过端到端验证。
