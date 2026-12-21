# Natural Disaster Intel 适配器

- 适配器标识：`natural-disaster-intel-a6ba81fb`
- 平台：Apify 托管的远端 MCP，地址来自注册表：`https://natural-disaster-intel-mcp.apify.actor/mcp`
- 适配器身份与平台身份分开：本包只使用自己的扩展标识和业务对象地址，不把上游工具逐个暴露为业务能力。
- 清单：`api_version: 2`，入口 `index.mjs`，`provides: []`，`services: ["mcp"]`

## 业务输入、输出与上游工具

本适配器只提供对象读取能力。每个对象地址读取一页内联结果，不依赖之前的查询、工具列表、会话或对话。由于上游工具不提供可单独冷启动读取的稳定记录 ID 接口，本包把列表记录内嵌在专用对象的 `data.items` 中，不生成不可解析的记录引用。

### `alert`：NOAA 天气预警

- 业务输入示例：`natural-disaster-intel-a6ba81fb@alert=CA`
- 地址格式：`natural-disaster-intel-a6ba81fb@alert=<州代码或 ALL>[?severity=<严重程度>&urgency=<紧迫性>&event=<事件类型>&limit=<1-100>]`
- 上游绑定：网关源 `disaster_weather_alerts`，对应上游工具 `disaster_get_weather_alerts`
- 参数转换：
  - 地址路径中的州代码，如 `CA` 或 `CA,NV`，转成 `states`；`ALL` 时省略 `states`
  - `severity` 转成 `severity`
  - `urgency` 转成 `urgency`
  - `event` 转成 `eventTypes`
  - `limit` 转成 `limit`，默认 20，允许 1-100
- 业务输出：`{ type: "alert", data: { query, total, count, items } }`
  - `query`：实际发给上游的参数
  - `items`：上游返回的天气预警记录内联数组
  - 不提供单条预警的独立可寻址引用

### `earthquake`：USGS 地震

- 业务输入示例：`natural-disaster-intel-a6ba81fb@earthquake=latest?minMagnitude=4&limit=10`
- 地址格式：`natural-disaster-intel-a6ba81fb@earthquake=latest[?minMagnitude=<数值>&maxMagnitude=<数值>&startDate=<YYYY-MM-DD>&endDate=<YYYY-MM-DD>&alertLevel=<级别>&limit=<1-100>]`
- 上游绑定：网关源 `disaster_earthquakes`，对应上游工具 `disaster_search_earthquakes`
- 参数转换：
  - 地址路径必须为 `latest`
  - `minMagnitude`、`maxMagnitude` 转成数值参数，并检查最小值不大于最大值
  - `startDate`、`endDate` 校验 `YYYY-MM-DD` 格式后原样传递
  - `alertLevel` 原样传递
  - `limit` 默认 20，允许 1-100
- 业务输出：`{ type: "earthquake", data: { query, total, count, items } }`
  - `items`：上游返回的地震记录内联数组
  - 不提供单条地震的独立可寻址引用

### `event`：FEMA 灾害声明

- 业务输入示例：`natural-disaster-intel-a6ba81fb@event=2025?states=CA&incidentTypes=Fire&limit=10`
- 地址格式：`natural-disaster-intel-a6ba81fb@event=<YYYY|YYYY-YYYY|all>[?states=<州代码>&incidentTypes=<事件类型>&limit=<1-100>]`
- 上游绑定：网关源 `disaster_fema_declarations`，对应上游工具 `disaster_search_fema_declarations`
- 参数转换：
  - 地址路径为单一年份时，同时设置 `yearFrom` 和 `yearTo` 为该年份
  - 地址路径为 `YYYY-YYYY` 时，设置 `yearFrom` 和 `yearTo`
  - 地址路径为 `all` 时省略年份参数
  - `states` 转成 `states`，支持逗号分隔的两位州代码
  - `incidentTypes` 转成 `incidentTypes`
  - `limit` 默认 20，允许 1-100
- 业务输出：`{ type: "event", data: { query, total, count, items } }`
  - `items`：上游返回的 FEMA 灾害声明记录内联数组
  - 不提供单条声明的独立可寻址引用

## 上游响应解析与错误

- `index.mjs` 只通过 `ctx.mcp.call(source, args)` 读取上游。`source` 是 `gateway.yaml` 中定义的网关源名，不是直接拼装上游 HTTP 请求。
- 优先读取 MCP 返回的 `structuredContent`；没有时从第一个 `type: "text"` 内容中解析 JSON。
- 从常见列表字段中查找记录数组，兼容直接数组、`data` 内嵌数组以及 `data` 对象内的列表字段；从常见计数字段中读取总数。
- 上游返回缺少可识别列表或不是有效 JSON 时，抛出 `UPSTREAM_UNEXPECTED_RESPONSE`，不伪造空结果或字段。
- 地址参数非法时抛出 `OBJECT_INVALID_REF`。
- 上游 `isError` 且错误文本包含凭据类关键字时抛出 `OBJECT_AUTH_REQUIRED`，其余上游错误抛出 `UPSTREAM_ERROR`。

## 部署说明

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放到扩展包根目录。
2. `asg-extension.json` 的 `entry` 指向 `index.mjs`；包内没有额外的 npm 依赖，使用 Node ESM 即可运行。
3. 将 `gateway.yaml` 片段合并到网关配置。三个 `search.sources` 分别绑定上游工具，`extensions` 的键严格使用适配器标识 `natural-disaster-intel-a6ba81fb`，`mcp_sources` 列出全部三个源。
4. 上游是远端 HTTP MCP，不需要本地启动进程。网关网络需要能访问 `https://natural-disaster-intel-mcp.apify.actor/mcp`。
5. 本包不声明网关搜索运行时：上游可查证工具均为结构化过滤或列表读取，没有证据表明存在可接收自由文本查询的统一搜索接口，因此 `provides` 为空。

## 凭据要求

- 当前 `gateway.yaml` 使用的是注册表中给出的公开远端地址，未配置 `Authorization` 头，也不包含任何实际凭据。
- 如果目标 Apify Actor 实际开启访问控制或后续要求令牌，需要自行在环境变量中配置凭据，并在源配置中使用 `env:环境变量名` 形式的占位引用，例如 `Authorization: "env:APIFY_TOKEN"`。具体是否需要以及 Header 名称必须按实际部署环境确认。
- Apify 平台计费与凭据访问是两件事；即使无需认证，也应确认 Actor 调用策略和费用设置。

## 未实测说明

- 本包依据节选中的 `gateway/src/routes/disasters.ts`、`gateway/src/main.ts` 和注册表元数据编写；`natural-disaster-intel-mcp` 的服务端源码与实时响应未完整出现在节选中。
- 因此上游返回数组的确切字段名、默认条数上限、日期与严重程度枚举值，以及远端地址是否需要认证，均未在真实网络下实测。
- 注册表描述提到该服务有 4 个工具，但节选中只能查证到 3 个带路由和参数证据的工具；本包只绑定这 3 个，不猜测未出现的第 4 个工具。
- 示例地址用于表达可直接解析的业务输入格式，未实际联网验证其当前返回的数据量。
