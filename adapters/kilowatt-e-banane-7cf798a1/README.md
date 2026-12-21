# Kilowatt e Banane 适配器

## 身份与上游

- 适配器 ID：`kilowatt-e-banane-7cf798a1`
- 上游平台：Kilowatt e Banane（`it.kilowattebanane/kilowattebanane`），意大利电力价格与家庭用电报价工具。
- 上游仓库：<https://github.com/Poldin/kilowattebanane>（版本 `1.1.1`）。
- MCP 端点：`https://www.kilowattebanane.it/api/mcp`，传输方式为 Streamable HTTP。
- 平台身份与适配器身份分开：`Kilowatt e Banane` 是上游名称，`kilowatt-e-banane-7cf798a1` 是本适配器标识。

## 业务对象

| 对象 | 地址格式 | 上游工具 | 凭据 | 说明 |
| --- | --- | --- | --- | --- |
| `price` | `kilowatt-e-banane-7cf798a1@price=<YYYY-MM-DD>` | `get_day_ahead_prices` | 不需要 | 指定日期的日前批发电价，使用上游默认分区口径，单位为 c€/kWh，不是零售电价。 |
| `bill` | `kilowatt-e-banane-7cf798a1@bill=<CAP>` | `find_best_electricity_offers` | 不需要 | 按意大利五位邮政编码 CAP 查询最便宜的家庭用电报价及年度账单估算，使用上游默认用电画像。 |
| `alert` | `kilowatt-e-banane-7cf798a1@alert=<token>` | `list_offer_alerts` | 需要提醒令牌 | 返回该令牌关联的优惠提醒列表；令牌必须由用户通过上游网站订阅流程取得。 |

示例：

- 电价：`kilowatt-e-banane-7cf798a1@price=2025-01-15`
- 账单估算：`kilowatt-e-banane-7cf798a1@bill=20121`
- 提醒：`kilowatt-e-banane-7cf798a1@alert=REPLACE_WITH_ALERT_TOKEN`（占位符，必须替换为真实令牌）

## 部署与绑定

将 `gateway.yaml` 片段合并到网关配置。三个上游原生工具各绑定一个 `mcp` 实例，均设置 `adapter_only: true` 并归入本扩展：

- `kwb_day_ahead_prices` → `get_day_ahead_prices`
- `kwb_best_offers` → `find_best_electricity_offers`
- `kwb_offer_alerts` → `list_offer_alerts`

上游是远端 MCP 服务，不需要本地 `npx` 进程，也不需要额外环境变量。适配器只通过 `ctx.mcp.call` 访问上游，仅调用上述三个只读工具；不会调用创建提醒、验证邮箱、续期、退订、反馈等写操作。`list_offer_alerts` 调用时不传续期参数。

## 凭据与安全

- `price`、`bill` 无需登录或 API Key。
- `alert` 需要上游签发的提醒令牌。令牌直接出现在对象地址中，属于敏感凭据，应避免在日志、截图或共享链接中暴露；适配器不会缓存或持久化令牌。
- 上游拒绝令牌、令牌无效或权限不足时，适配器返回 `OBJECT_AUTH_REQUIRED`；日期或 CAP 无数据时返回 `OBJECT_NOT_FOUND`。

## 未实测与假设

本适配器未在真实网关上执行端到端实测，也未在本次环境中调用线上端点。节选材料只给出了工具名称和功能说明，没有给出完整的输入 Schema 或响应示例，因此实现基于文档作如下最小假设：

- `get_day_ahead_prices` 接受 `date` 参数；省略分区时上游返回默认分区或全国口径。
- `find_best_electricity_offers` 仅传 `cap` 即可使用默认家庭用电画像。
- `list_offer_alerts` 接受 `token` 参数且不传续期参数时为只读查询。
- 响应优先读取 MCP `structuredContent`，缺失时解析首个文本内容中的 JSON；上游以 `isError` 或失败状态返回时不会被当作对象数据。

若上游实际参数名或默认行为不同，需要按线上 Schema 调整对应调用，而不是扩展地址格式。历史价格、发电结构、用电时段建议、供应商查询、平台统计、Terna 数据、每日价格邮件以及搜索能力未在本次适配中实现。
@@
