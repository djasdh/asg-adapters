# Meter Rides 只读适配器

- 适配器 ID：`meter-rides-3749e5da`
- 上游：Meter Rides MCP，远端地址 `https://www.meterapp.co/api/mcp/rider`
- 能力边界：只读；不创建、修改、取消、分配、发送或确认任何上游写操作。
- 所有读取都以当前 Meter 账号的身份和权限为准，不跨账号读取。

## 业务能力与输入输出

### 1. 搜索车队

- 搜索入口：`gateway.search:meter-rides-3749e5da`
- 业务输入：`query`，按空格分词后匹配车队名称、城市、国家、币种或时区；`options.recallLimit` 控制候选数量，默认 10，范围 1–50；`options.signal` 用于取消。
- 上游读取：调用 `list_fleets`，参数 `{ "limit": 100 }`。
- 中间转换：取当前账号可访问的第一页车队，按查询词做本地不区分大小写的全部词命中筛选，并把每条结果转换为可直接解析的 `fleet` 引用。最多返回一页上游结果，不枚举后续车队页。
- 业务输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`，其中 `ref` 形如 `meter-rides-3749e5da@fleet=<uuid>`。失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 说明：这是账号内车队搜索，不是 Meter 全局车队目录，也不会替代上游的预约或行程检索。

### 2. 读取车队 `fleet`

- 业务引用：`meter-rides-3749e5da@fleet=<uuid>`
- 业务输入：已知车队 UUID，无需先搜索。
- 上游读取：`get_fleet`，参数 `{ "fleet_id": "<uuid>" }`。
- 中间转换：原样返回上游车队详情对象；增加 `links.bookings`，指向该车队的预约集合引用，不预取预约。
- 业务输出：`{ type: "fleet", data, links: { bookings: { ref, text } } }`。
- 访问条件：调用者必须是该车队成员；普通司机只得到上游允许公开的字段，所有者或管理员可得到管理设置字段。

### 3. 读取预约 `booking`

- 业务引用：`meter-rides-3749e5da@booking=<uuid>`
- 业务输入：已知预约 UUID，无需先搜索。
- 上游读取：`get_booking`，参数 `{ "booking_id": "<uuid>" }`。
- 中间转换：原样返回上游预约对象，不额外读取乘客、司机、报价或行程。
- 业务输出：`{ type: "booking", data }`。
- 访问条件：车队所有者或管理员、预约所属车队的成员、被分配司机或下单乘客可读取；其他调用者由上游返回未找到或无权限错误。

### 4. 读取车队预约集合 `bookings`

- 业务引用：`meter-rides-3749e5da@bookings=fleet:<uuid>`；后续页追加 `&cursor=<URL 编码的上游不透明游标>`。
- 业务输入：车队 UUID，可选上游游标；页面大小固定为 50，避免一次拉取过多记录。
- 上游读取：`list_bookings`，参数 `{ "fleet_id": "<uuid>", "limit": 50, "cursor": "<cursor>" }`；第一页不传 `cursor`。
- 中间转换：只读取当前这一页；把每条预约转换为 `{ ref, text }` 引用记录，不把上游 `next_cursor` 当作对象。构造 `links.next` 时把上游游标 URL 编码后放入集合引用。
- 业务输出：`{ type: "bookings", data: { items: [{ ref, text }] }, links: { next?: { ref, text } } }`。
- 翻页说明：上游使用不透明游标，适配器无法可靠反推出上一页游标，因此只提供 `next`，不伪造 `prev`。
- 访问条件：车队所有者或管理员通过 `fleet_id` 读取该车队预约；被分配司机按上游 `scope: "auto"` 只看到自己的预约。实际可见范围由上游决定。

## 上游工具与参数对应

| 网关私有源键 | 上游工具 | 调用参数 | 用途 |
| --- | --- | --- | --- |
| `meter_rides_list_fleets` | `list_fleets` | `limit: 100` | 车队搜索的数据来源 |
| `meter_rides_get_fleet` | `get_fleet` | `fleet_id` | 读取指定车队 |
| `meter_rides_get_booking` | `get_booking` | `booking_id` | 读取指定预约 |
| `meter_rides_list_bookings` | `list_bookings` | `fleet_id`、可选 `cursor`、`limit: 50` | 读取一页车队预约 |

所有调用均通过 `ctx.mcp.call` 只读执行。未绑定或调用任何写入工具、`dry_run`、`proposal_id`、反馈提交、报价发送或行程修改工具。

## 地址、响应解析与错误

- 只接受由适配器生成的 UUID 引用；格式错误抛 `OBJECT_INVALID_REF`。
- 优先读取 MCP `structuredContent`；没有时解析第一个文本内容块中的 JSON。
- 上游 `isError` 不会当作对象返回：包含权限、认证、401、403 等特征时抛 `OBJECT_AUTH_REQUIRED`；包含未找到、404 等特征时抛 `OBJECT_NOT_FOUND`；其他抛 `UPSTREAM_ERROR`。
- 列表响应兼容顶层数组以及 `items`、`fleets`、`bookings`、`results` 字段；游标兼容 `next_cursor`、`nextCursor` 和 `pagination.next_cursor`。若实际响应不符合这些结构，适配器明确失败而不是返回空壳。

## 部署

1. 将四个源文件放入扩展目录，确保 `asg-extension.json`、`index.mjs`、`gateway.yaml` 位于同一扩展包中。
2. 网关按 `gateway.yaml` 的 `search.sources` 注册四个上游 MCP 工具实例，只有 `extensions.meter-rides-3749e5da.mcp_sources` 中列出的私有源可供本适配器使用。
3. 入口文件不需要安装依赖，直接由网关加载 `index.mjs` 并从 manifest 注册 `fleet`、`booking`、`bookings` 对象和搜索入口。
4. 网关需要能够访问 `https://www.meterapp.co/api/mcp/rider`。

## 凭据要求

- 上游是远端 Streamable HTTP MCP。当前材料未提供免凭据的公开读取示例，因此不假设存在匿名访问。
- 在网关运行环境中设置 `METER_AUTHORIZATION`，值为上游要求的完整 `Authorization` 请求头内容。该值属于账号凭据，不要写入扩展包、YAML、README 或日志。
- 若上游账号要求特定认证方案或额外请求头，应按 Meter 的实际授权说明配置网关环境变量；本包不包含也不推测任何真实令牌、Cookie 或 API Key。
- 未设置凭据或账号无相应角色时，搜索返回失败结果，对象读取抛出认证或权限错误；普通骑手可能没有任何车队，因此车队搜索结果为空。

## 未实测与已知边界

- 本包根据题供的 Meter 工具文档和 DTO 描述编写，未使用真实凭据连接上游，未做在线联调；响应外层结构和分页字段名采用防御性兼容，真实部署前应以实际 MCP 返回复核。
- 未实现 `trip`、`quote`、`invoice`、`customer`、`feedback` 等对象，也未实现车辆、成员、费率、指标、评价或行程集合读取，因为题供节选没有给出足以稳定定位和解析这些读取的完整证据。
- 不提供全局车队搜索；搜索只过滤当前账号通过 `list_fleets` 返回的第一页车队，上游单页上限为 100。
- 预约集合只提供游标下一页，不提供上一页；预约链接不附带 `links.fleet`，以避免向可能不是车队成员的乘客生成无法解析的车队引用。
- 不预取关联数据。车队只给出预约集合链接，预约详情、下一车队的预约页或后续页由调用者按需再次读取。
- 所有跨记录汇总、筛选、对比和导出均由调用者在获得对象或集合页后自行处理，适配器不做分析或批量拼接。
