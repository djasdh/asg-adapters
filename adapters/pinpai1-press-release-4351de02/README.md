# 品牌一号媒体资源与发稿订单适配器

- 适配器 ID：`pinpai1-press-release-4351de02`
- 上游 MCP：Pinpai1 Press Release（注册表 ID：`io.github.soyoungtim/pinpai1-ruanwen`）
- 上游仓库：https://github.com/soyoungtim/pinpai1-mcp-server
- 服务地址：`https://www.pinpai1.com/mcp/index.php`
- 传输方式：Streamable HTTP（远端）
- 上游鉴权：OAuth 2.1，动态客户端注册 + PKCE S256，首次调用工具时触发；公开工具允许匿名调用
- 适配器定位：只读单源适配器，只通过 `ctx.mcp.call` 访问上游

本适配器与品牌一号官方无关，仅将上游 MCP 的只读能力映射为 ASG 对象和搜索。`create_order` 是写操作，未绑定，也不会被调用。

## 对象与地址

| 类型 | 地址格式 | 上游工具 | 凭据条件 | 说明 |
| --- | --- | --- | --- | --- |
| `media` | `pinpai1-press-release-4351de02@media=<media_id>` | `get_media_detail` | 匿名可用 | 按媒体编号读取媒体详情、案例和价格。匿名时价格可能显示为 `***`。 |
| `collection` | `pinpai1-press-release-4351de02@orders[?page=<n>&page_size=<1-50>&status=<0-3>]` | `list_my_orders` | 需要账号授权 | 当前账号订单列表。`status`：0 待处理、1 已接单、2 已发布、3 已驳回。翻页通过顶层 `links.next` / `links.prev` 表示。 |
| `order` | `pinpai1-press-release-4351de02@order=<rwid>` | `get_order_detail` | 需要账号授权 | 单条订单记录，可查看发布链接或驳回原因。 |
| `account` | `pinpai1-press-release-4351de02@account=me` | `get_my_account` | 需要账号授权 | 当前账号的会员等级、余额、可提现金额。 |

`media_key` 是上游的内部凭据，适配器不会把它放进地址、搜索摘要或返回数据；所有返回对象都会递归移除 `media_key`、`mediaKey` 和常见令牌字段。媒体地址只用 `media_id`，不使用 `media_key`。

`orders` 不支持的参数会直接报 `OBJECT_INVALID_REF`。未提供 `page` 时为第 1 页，未提供 `page_size` 时为 20；上游返回当前页记录数达到 `page_size` 时生成下一页链接。该判断不依赖上游返回总数。

## 搜索

搜索入口：`gateway.search:pinpai1-press-release-4351de02`。

- 调用上游 `search_media`，把搜索词原样作为 `query`，把 `options.recallLimit` 限制在 1–50 后作为 `limit`。
- 每条结果返回 `ref: pinpai1-press-release-4351de02@media=<media_id>` 和单行摘要；摘要来自实际媒体记录，已移除内部凭据字段。
- 匿名可调用；匿名时上游返回的价格可能被打码。
- 未把行业、地区、价格区间等额外筛选暴露为搜索参数，只支持上游文档中的自由文本查询。

公开、无需凭据的调用路径是搜索和媒体详情。可用搜索词示例：`教育 门户 高权重`、`财经 媒体 发稿`。这些查询在形式上有效，但本次生成未联网执行，不能保证结果数量。

## 部署与凭据

1. 将 `gateway.yaml` 片段合入 ASG 网关配置；扩展键名和对象地址前缀必须保持 `pinpai1-press-release-4351de02`。
2. 公开源 `pinpai1_release_search_media`、`pinpai1_release_get_media_detail` 不发送 `Authorization`，可匿名使用。
3. 受保护源 `pinpai1_release_get_my_account`、`pinpai1_release_list_my_orders`、`pinpai1_release_get_order_detail` 使用：
   - 环境变量：`PINPAI1_AUTHORIZATION`
   - 变量值必须是完整的请求头值，形如 `Bearer <OAuth access token>`
   - 该令牌需通过品牌一号的 OAuth 流程在外部获取并负责刷新，不得写入仓库或配置文件
4. 如果只需要公开搜索和媒体详情，可删除三个受保护源及其在 `mcp_sources` 中的绑定，避免未设置 `PINPAI1_AUTHORIZATION` 时受保护源初始化失败。
5. 本适配器和网关片段不实现动态客户端注册、PKCE 授权跳转、令牌刷新或交互式登录。若网关自身支持该服务器的 OAuth 发现与令牌管理，应以网关实际能力为准；本片段只提供静态 Bearer 头方案。

## 对象选择说明

- `media` 对应上游真正可独立寻址的投稿媒体；媒体价格和认证标记是媒体详情的一部分，没有另造独立的 `price` 对象。
- `order` 与 `collection` 对应品牌一号的发稿订单；`place` 语义上的“下单”是写操作，明确不实现。
- `account` 对应当前登录账号，便于查看余额和会员资格，但必须由外部提供授权令牌。
- 上游材料没有任何音乐曲目接口，因此没有创建 `music-track` 对象。
- `list_filters` 只是筛选项字典，本次未作为独立业务对象暴露。

## 未实测与已知限制

- 本次生成没有实际联网调用上游，也没有使用任何真实账号或令牌。所有结论仅来自所提供的 README 节选和 MCP 注册表信息。
- 成功响应优先读取 MCP `structuredContent`；没有时解析第一个文本内容块的 JSON。列表字段按 `items`、`list`、`media`、`results`、`records`、`orders` 及一层 `data` 包装识别。若上游实际字段不同，适配器会报 `OBJECT_INVALID_RESPONSE`，不会伪造记录。
- 搜索引用依赖 `search_media` 返回可用的 `media_id`。上游文档只明确 `get_media_detail` 接受 `media_id` 且称其为旧参数，并未列出搜索结果中的完整字段；如果该字段缺失或旧参数已不可用，搜索会报错或媒体引用无法解析。
- 订单列表依赖每条记录包含 `rwid`，订单详情按 `rwid` 调用 `get_order_detail`。如果上游只提供批次号 `order_id` 或调整了字段，订单引用需要相应修改。
- 受保护工具使用静态 Bearer 头，是否被上游 MCP 端点直接接受、令牌有效期和刷新方式均未验证。若上游要求完整 OAuth 挑战流程，需要由支持该流程的客户端或网关接管。
- 媒体源固定匿名读取，因此即使已为订单配置了令牌，媒体详情和搜索中的价格仍可能被打码，未实现“用账号令牌获取媒体专属价格”的分支。
- `orders` 的下一页链接按“当前页记录数达到 `page_size`”推断；如果上游返回不足一页但仍有后续数据，适配器不会生成下一页。
- 清单中的 `media=1`、`order=1` 仅用于展示编号格式，不代表已核实存在这些记录；`account=me` 和 `orders` 是确定的地址形式，但实际读取仍分别需要授权或匿名条件满足。
