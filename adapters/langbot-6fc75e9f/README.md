# Langbot 预测市场适配器

## 身份与范围

- 平台身份：Langbot，注册表 `ai.langbot/langbot`，上游 MCP 地址 `https://mcp.langbot.ai/mcp`。
- 适配器身份：`langbot-6fc75e9f`，与平台名分开命名。manifest 的 `id` 和 `gateway.yaml` 的 `extensions` 键均为该值。
- 搜索运行时身份：`gateway.search:langbot`，`group` 为 `gateway.search`，`name` 为 `langbot`。
- 只做只读业务读取：已记录订单簿事件、托管机器人报告、机器人订单与成交页。不调用部署、推广、连接 Kalshi、停止机器人等写入工具。
- 已知事件 ID 或机器人 ID 均可通过 `resolve` 冷启动读取，不依赖先前搜索、工具列表或会话。

## 业务对象

| 类型 | 地址与业务输入 | 上游工具 | 中间转换与输出 |
| --- | --- | --- | --- |
| `book` | `langbot-6fc75e9f@book=<event_id>`；输入为已记录订单簿事件 ID | `sim_events`，无参数 | 从返回的数组或 `events/items/results/sim_events` 列表中逐个取 `event_id/eventId/id`，精确匹配后返回 `{type:"book",data:<原事件记录>}`。未匹配抛 `OBJECT_NOT_FOUND`。 |
| `paper` | `langbot-6fc75e9f@paper=<bot_id>`；输入为托管机器人 ID | `bot_report({bot_id})` | 返回内容若是对象则合并为 `{...报告,bot_id}`；若是文本则输出 `{bot_id,report:<文本>}`。附 `links.orders` 指向同一机器人的 `order` 页。该对象只是机器人报告，不推断其属于纸面还是实盘。 |
| `order` | `langbot-6fc75e9f@order=<bot_id>`；输入为托管机器人 ID | `hosted_bot_trades({bot_id})` | 返回 `{type:"order",data:{bot_id,result:<上游原始订单/成交/持仓页>}}`，并附 `links.paper` 指回机器人报告。由于证据未给出单笔订单的独立定位工具或 ID，本类型表示该机器人整页订单与成交，不生成不可解析的单笔订单引用。 |

`paper` 与 `order` 的 `links` 仅声明关联地址，不预取。`book` 不附加未经证据确认的关联。

## 搜索能力

- 引擎：`gateway.search:langbot`，需要非空查询，返回 `{ok,latencyMs,results:[{ref,text}]}`。
- 数据来源：`sim_events` 的事件候选映射为 `book`，`list_hosted_bots` 的机器人候选映射为 `paper`。
- 中间转换：将查询按空白拆为小写词元；把每条上游记录序列化为单行文本后做“所有词元均出现”的本地过滤；最多返回 `options.recallLimit` 条，默认 10、上限 50。`text` 强制压成单行。
- 不返回 `order` 候选，避免为了搜索而逐机器人预取订单；订单页通过 `paper` 结果的 `links.orders` 到达。
- 未使用 `search_markets`：节选只说明了工具名，没有给出其参数与返回 Schema，且其市场结果没有对应的已声明业务对象，因此不猜测其输入输出。
- 两个上游来源相互独立。若一个来源失败但另一个来源有结果，返回可用结果；若没有结果且存在来源错误，返回 `{ok:false,error:{kind:"api",message}}`。空查询直接返回空结果。

## 上游工具与网关绑定

| 网关源键 | 原生工具 | 用途 |
| --- | --- | --- |
| `langbot_sim_events` | `sim_events` | 搜索与定位 `book` |
| `langbot_list_hosted_bots` | `list_hosted_bots` | 搜索 `paper` 候选 |
| `langbot_bot_report` | `bot_report` | 读取 `paper` |
| `langbot_hosted_bot_trades` | `hosted_bot_trades` | 读取 `order` 页 |

四个绑定均为 `adapter_only: true` 的远程 `http` MCP 源，全部列入 `extensions.langbot-6fc75e9f.mcp_sources`，没有重复。

## 部署

1. 将本目录作为 id 为 `langbot-6fc75e9f` 的扩展安装到 ASG 网关。
2. 把 `gateway.yaml` 的 `search.sources` 与 `extensions` 合并进网关配置；源键已使用独特的小写下划线名称。
3. 不需要 npm 包、构建步骤或额外依赖；入口为单文件 ESM `index.mjs`。
4. 上游为 Streamable HTTP 远程 MCP，启动方式就是配置中的 URL，不启动本地进程。

## 凭据与登录条件

- 适配器不保存任何静态密钥，也不配置 `Authorization` 头；上游说明首次调用会在浏览器中完成 Langbot 登录，没有可复制的令牌。
- 网关或其 MCP HTTP 客户端必须能够完成上游的交互式登录并保持会话，或者由部署环境提供已授权的会话。否则调用会失败，读取侧会尽量把含 auth/sign-in/401/403 等错误映射为 `OBJECT_AUTH_REQUIRED`。
- 不配置 Kalshi API key。只读报告、订单和成交不需要适配器接触 Kalshi 私钥；连接 Kalshi、实盘推广等写入能力不在本适配器范围内。
- 若上游对 `sim_events` 也要求登录，则不存在无凭据可成功读取的已验证示例；材料没有证明存在公开匿名工具。

## 未实测与限制

- 本次交付没有调用线上 MCP，也未验证任何真实事件 ID、机器人 ID 或 OAuth 流程。
- 材料只有工具名和行为描述，没有四个工具的参数 Schema 与成功响应 Schema。因此只使用文档明确出现的参数 `bot_id`，无参工具传空对象；列表字段名、ID 字段名和错误分类均为防御性兼容解析，真实响应若采用其他结构需要调整。
- manifest 中的 `examples` 使用合法地址格式和显式占位 ID，不是已存在对象。实际部署后应先用引擎搜索取得真实 `book` 或 `paper` 引用，再把 `REPLACE_WITH_EVENT_ID`、`REPLACE_WITH_BOT_ID` 替换为真实值；在未取得真实 ID 前不能声称这些示例可直接读取。
- `paper` 仅按 `bot_id` 返回报告，不解析报告文本来判定纸面/实盘或策略类型。
- `order` 是机器人级订单/成交页而非单笔订单；上游未给出可验证的单笔订单定位方式。
- 搜索只在事件与机器人列表的可见文本上做本地匹配，不做语义排序、分页游标或跨对象组合分析；组合、筛选和分析交由 Agent 在 Python 中完成。
