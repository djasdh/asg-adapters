# UK Companies House Leads ASG 扩展包

本扩展包对应 Apify Actor `dedicated_crest/uk-companies-house-leads`，用于按条件查询英国 Companies House 新设公司线索。包内只暴露一个搜索能力与一个线索对象读取能力，不把上游 MCP 工具逐个照搬为业务能力。

## 业务能力

### 1. 搜索：返回候选线索

- 能力标识：`gateway.search:uk-companies-house-leads-92d74387`
- 查询输入：`options` 之外，查询串为 `key=value&key=value` 形式；适配器将其解析为扁平的 Actor 输入对象。
- 示例查询：`maxItems=3`、`postcode=SW1A&maxItems=3`。
- `recallLimit` 只限制返回给调用者的候选行数，不会修改上游查询。
- 每条候选返回：
  - `ref`：可冷启动读取的线索地址；
  - `text`：以 `UK company lead:` 开头的单行 JSON 摘要，超长时截断至 1200 字符。
- 没有查询结果时返回 `ok: true` 和空 `results` 数组；上游失败时返回 `ok: false`。
- `options.signal` 会在存在时作为第三个参数传给 `ctx.mcp.call`。

查询串中的字段名直接采用该 Actor 的输入字段，适配器不做字段重命名。节选材料没有提供 Actor 的完整输入 JSON Schema，因此代码不硬编码 `sicCodes`、日期范围等具体键名；`postcode` 来自材料明确描述的筛选维度，`maxItems` 是示例中使用的条目上限参数，完整字段应以该 Actor 实际输入 Schema 为准。

### 2. 对象读取：返回指定线索

- 对象类型：`lead`
- 地址格式：`uk-companies-house-leads-92d74387@lead=<percent-encoded query string with &_row=n>`
- 示例地址：`uk-companies-house-leads-92d74387@lead=maxItems%3D1%26_row%3D0`
  - 解码后为 `maxItems=1&_row=0`，表示用 `{"maxItems":1}` 调用上游并读取第 0 行。
- 返回数据：
  - `item`：上游返回的该行原始线索对象；
  - `index`：起定位作用的零基行号；
  - `input`：用于复现查询的 Actor 输入对象。
- 地址中携带完整查询与 `_row`，因此不需要先执行搜索、保存会话或持有内部 ID 即可读取。
- 行号是位置定位：同一查询及上游结果顺序变化时，同一 `_row` 可能对应不同记录。需要稳定定位时，应在查询中固定日期等筛选条件，或在读取后核对 `item` 内容。

## 上游工具与中间转换

- 网关来源别名：`apify_uk_companies_house`
- 上游原生工具名：`uk-companies-house-leads`
- 传输方式：Streamable HTTP，URL 为 `https://mcp.apify.com/?tools=dedicated_crest/uk-companies-house-leads`
- 适配器通过 `ctx.mcp.call('apify_uk_companies_house', input)` 只读调用上游，不直接访问网络。
- 搜索和对象读取使用同一个上游工具；`index.mjs` 只完成参数解析、引用编码、响应解析和行选择。
- 响应解析顺序：
  1. 若 MCP 结果为错误，抛出上游错误；
  2. 若有 `structuredContent`，直接使用；
  3. 否则从后向前尝试解析文本内容中的 JSON；
  4. 从数组、`items`、`datasetItems`、`data` 或 `data.items` 中提取线索列表。
- 上游返回 401、403、未授权或 token 相关错误时，对象读取使用 `OBJECT_AUTH_REQUIRED`；其他解析或上游错误直接抛出。无效引用使用 `OBJECT_INVALID_REF`，行不存在或查询无结果使用 `OBJECT_NOT_FOUND`。
- 适配器不聚合多个来源、不本地筛选、不预取关联对象，也不导出数据。

## 部署与凭据

1. 在网关中应用 `gateway.yaml`，并确保 `search.sources` 能解析到 `apify_uk_companies_house`。
2. 设置环境变量 `APIFY_API_TOKEN`，其值应为完整的 Authorization 头值，例如 `Bearer apify_api_xxx`；不要把实际凭据写入包文件或 YAML。
3. 该托管端点也可以经由 Apify OAuth 使用，但当前网关配置只配置了静态请求头，未实现 OAuth 登录流程。
4. Actor 运行会计费到使用该令牌的 Apify 账户；每次搜索或对象读取都会实际运行一次 Actor。
5. 超时设置为 120 秒，可按网络状况调整。

## 未实测情况

- 生成该包的环境没有可用的 Apify 令牌，也没有执行真实 MCP 调用，因此未进行线上实测。
- 材料中的 `server.json` 和 README 只说明远程端点与 Actor 能力，没有给出 `tools/list` 结果。原生工具名 `uk-companies-house-leads` 由 scoped URL 中的 Actor slug 推断，可能与实际暴露名称不同。
- 实际 Actor 输入字段名、输出对象结构、是否直接返回数据集条目以及错误文本格式均未在节选中给出；代码采用通用响应提取和原始条目透传，不对公司名称、公司编号或输出字段名作假设。
- 若实际上游工具要求不同的调用包装、不同的原生工具名，或输出结构与上述兼容列表不同，需要在获得真实 Schema 和一次实际响应后调整 `gateway.yaml` 或解析函数。
