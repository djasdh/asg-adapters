# synup-5a965cc1

Synup 只读适配器，面向本地商户的地点、目录刊登概览、评论页和帖子页。所有能力都通过 `ctx.mcp.call` 调用 `gateway.yaml` 中绑定的私有上游工具，不修改 Synup 数据，不执行回复评论、创建帖子或更新对象等写操作。

## 业务能力

### 搜索地点

- 业务输入：`query` 字符串；`options.recallLimit` 可选，用于限制返回候选数。
- 业务输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`，每个 `ref` 形如 `synup-5a965cc1@location=<locationId>`。
- 失败输出：`{ ok: false, latencyMs, error: { kind: 'api', message } }`。
- 上游工具：`list_locations`，参数为 `{ search: query }`。
- 中间转换：从上游响应中提取 `locations` 数组，读取地点 ID，拼装地点引用，并把名称、地址、状态压成单行候选文本。上游没有返回地点时返回空结果；上游报错时返回失败对象。
- 限制：只搜索地点，不搜索客户、评论、帖子或单条刊登；不会自动取第一条结果代替用户选择。

### 读取地点 `location=<locationId>`

- 业务输入：地点引用中的 `locationId`。
- 业务输出：`{ type: 'location', data, links }`。`data` 是地点完整档案；`links` 提供该地点的刊登概览、评论页、帖子页引用，不预取这些关联对象。
- 上游工具：`get_location_by_id`，参数为 `{ locationId }`。
- 中间转换：解包上游可能返回的 `{ location: ... }` 或 `{ data: ... }` 外层结构。

### 读取刊登概览 `listing=<locationId>`

- 业务输入：地点引用中的 `locationId`。
- 业务输出：`{ type: 'listing', data, links: { location } }`。`data` 是该地点在各目录的刊登概览；`links.location` 指向地点档案。
- 上游工具：`get_location_listing_overview`，参数为 `{ locationId }`。
- 中间转换：解包上游可能返回的 `overview`、`listingOverview`、`listing_overview` 或 `data` 外层结构。
- 说明：这里以地点为粒度读取“刊登概览”，不伪造单条目录刊登 ID。

### 读取评论页 `review=<locationId>`

- 业务输入：地点引用中的 `locationId`。
- 业务输出：`{ type: 'review', data: { locationId, reviews }, links: { location } }`。评论记录内嵌在 `data.reviews` 中，不生成不可解析的单条评论引用。
- 上游工具：先调用 `get_location_by_id` 获取地点档案并提取 `clientId`，再调用 `list_reviews`，参数为 `{ clientId, locationId }`。
- 中间转换：`clientId` 是 `list_reviews` 必需的内部标识，由适配器从地点档案中取得，调用者不需要预先获取或拼接。
- 限制：上游证据未给出 `list_reviews` 的翻页参数，因此不生成 `links.next` 或 `links.prev`，只返回本次上游调用给出的评论记录。

### 读取帖子页 `post=<locationId>`

- 业务输入：地点引用中的 `locationId`。
- 业务输出：`{ type: 'post', data: { locationId, posts }, links: { location } }`。帖子记录内嵌在 `data.posts` 中，不生成不可解析的单条帖子引用。
- 上游工具：`list_posts`，参数为 `{ locationId }`。
- 中间转换：提取上游响应中的 `posts` 数组并嵌入 `data.posts`。
- 限制：上游证据未给出 `list_posts` 的翻页参数，因此不生成翻页链接，只返回本次上游调用给出的帖子记录。

## 上游工具与私有绑定

`index.mjs` 只调用以下私有来源键，不直接调用原生工具名：

| 私有来源键 | 原生 MCP 工具 | 用途 |
| --- | --- | --- |
| `synup_5a965cc1_list_locations` | `list_locations` | 按关键词搜索地点 |
| `synup_5a965cc1_get_location_by_id` | `get_location_by_id` | 读取地点完整档案 |
| `synup_5a965cc1_get_location_listing_overview` | `get_location_listing_overview` | 读取地点刊登概览 |
| `synup_5a965cc1_list_reviews` | `list_reviews` | 读取某地点评论列表 |
| `synup_5a965cc1_list_posts` | `list_posts` | 读取某地点帖子列表 |

这些绑定均为 `adapter_only: true`，不对外暴露为独立工具。

## 部署

1. 将本目录作为扩展 `synup-5a965cc1` 加载，入口为 `index.mjs`，清单为 `asg-extension.json`。
2. 网关需要合并 `gateway.yaml` 中的 `search.sources` 和 `extensions.synup-5a965cc1`。扩展键必须保持 `synup-5a965cc1`，不能把连字符改成下划线。
3. 上游地址为 `https://ai.synup.com/mcp`，传输方式为 Streamable HTTP。网关需要能向该地址发送带 OAuth 授权的 `Authorization` 请求头。

## 凭据与账号条件

- 需要 Synup 账号，且工作区套餐包含 Developer API，或处于 Synup 免费试用期。
- Synup MCP 使用 OAuth 2.1 浏览器登录，不需要也不接受把 Developer API Key 当作 MCP 凭据。`gateway.yaml` 中的 `SYNUP_MCP_AUTHORIZATION` 只存放经 OAuth 登录后得到的授权请求头完整值，例如 `Bearer <access-token>`，不要写入源码或提交到仓库。
- 本适配器不实现 OAuth 登录、授权码交换或令牌刷新。若网关自身不能完成 OAuth，需要由具备认证能力的代理或会话管理器负责登录，并通过 `SYNUP_MCP_AUTHORIZATION` 注入有效授权头。
- 登录 Synup 时，如果出现 “List tools upfront” 选项，需要勾选，使 `list_locations`、`get_location_by_id`、`get_location_listing_overview`、`list_reviews`、`list_posts` 以直接工具名暴露。若只暴露 `search_os_tools`、`list_os_tools`、`describe_os_tool`、`describe_os_tools`、`call_os_tool` 这五个查找器工具，本包未绑定这些查找器，因为材料没有给出 `call_os_tool` 的精确参数结构。
- 权限按 Synup 工作区角色和客户访问范围生效；无权限、套餐不含功能、未登录或令牌失效时，适配器会把上游错误抛给调用方或作为搜索失败返回。

## 未实测情况

- 当前没有可用的 Synup 凭据，未对真实 MCP 服务执行登录、工具发现或调用测试。
- 对象字段结构、`get_location_by_id` 的 `locationId` 参数、`get_location_listing_overview` 的 `locationId` 参数以及 `list_posts` 的 `locationId` 参数，均依据材料中的工具职责和命名整理；代码对常见外层包装和 `structuredContent` / `content[].text` 两种 MCP 返回形式做了兼容，但未用真实响应验证。
- 如果实际 `list_posts` 还要求 `clientId`，或上游工具使用不同的分页字段，需要依据真实工具 Schema 调整；本包不猜测额外必填参数，也不伪造翻页链接。
