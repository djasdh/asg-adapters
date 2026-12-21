# kukemc-bili-cli-70274831

哔哩哔哩只读适配器，基于 `kukemc/bili-cli` 的 MCP 服务，对外提供视频详情和一页视频评论。

平台是哔哩哔哩（bilibili），适配器身份是 `kukemc-bili-cli-70274831`，两者分开。本包不提供搜索能力；证据中没有可核实的 MCP 搜索工具与响应结构，因此未声明 `search`。

## 业务输入

所有输入都通过对象 ref 表达，调用者不需要先取内部 ID、评论区 oid 或拼上游参数。

- `video=<BV号>`：按 BV 号读取视频详情。例如 `kukemc-bili-cli-70274831@video=BV1GJ411x7h7`。
- `comments=video:<BV号>:<hot|time>:<页码>`：读取某个视频评论区的一页根评论。`hot` 按热度，`time` 按时间，页码从 1 开始。例如 `kukemc-bili-cli-70274831@comments=video:BV1GJ411x7h7:hot:1`。

## 业务输出

- `video`：返回上游视频详情对象，包含 `bvid`、`title`、`owner`、`stat`、`pages` 等字段。响应必须含字符串 `bvid`，否则报错。
- `comments`：返回该页评论数据，至少包含 `items` 数组，并保留上游返回的 `oid`、`page`、`total`、`pinned` 等字段。通过顶层 `links` 给出可解析的上一页 `prev` 和下一页 `next`；关联页不预取。
- 错误使用 `OBJECT_INVALID_REF`、`OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`、`OBJECT_UPSTREAM_ERROR` 等代码抛出。

## 上游工具与中间转换

- 上游工具 `video_info`：参数为 `{ video_id: "<BV号>" }`。`index.mjs` 从 `video=<BV号>` 解析 BV 号后直接调用，不依赖搜索或会话。
- 上游工具 `comment_list`：参数为 `{ target: "<BV号>", type: "video", sort: "hot|time", page: <整数> }`。适配器把评论页 ref 中的 BV 号、排序和页码转换为上游参数；不读取楼中楼、不预取后续页。
- 上游返回可能是 MCP `structuredContent` 或 `content[0].text` 中的 JSON。适配器兼容 `{ok:true,data:...}`、`{ok:false,error:{code,message}}` 以及直接对象；对 `not_found`、`not_logged_in`、`auth_expired`、`invalid_argument` 做错误码映射。
- 评论翻页链接按上游每页约 20 条及 `total` 计算；如果上游未给可直接使用的总数，则以本页是否满 20 条判断是否存在下一页。

## 部署

1. 网关运行环境需要可用的 `uv`/`uvx` 和网络，以便启动 `bili-agent[mcp]==1.4.0` 的 `bili mcp serve`。
2. `gateway.yaml` 为 `video_info` 和 `comment_list` 各绑定一个私有 `adapter_only` 工具实例，均通过 stdio 启动同一个上游 MCP 服务；`extensions` 键严格使用适配器 ID。
3. 本包不需要额外 npm 包，也没有引入其他依赖。

## 凭据要求

- `video` 和评论第 1 页可匿名读取，不需要本适配器提供凭据。
- 评论第 2 页及以后，上游要求哔哩哔哩登录。需要先在网关运行所用的同一用户环境下，用上游 `bili` CLI 完成扫码登录，让上游自行保存登录凭据；本包不读取、不保存、不转发任何 Cookie 或密钥。未登录时上游的登录错误会映射为 `OBJECT_AUTH_REQUIRED`。

## 未实测情况

- 本包未在真实 MCP 会话中联网实测；`video_info` 与 `comment_list` 的工具名、参数名依据节选中的命令实现与字段推断，节选未包含 `mcp_server.py`。若实际 MCP 工具名或参数名不同，只需调整 `gateway.yaml` 的 `tool` 和 `index.mjs` 中的调用参数。
- 示例 BV 号仅用于说明格式；是否仍可读取取决于上游当前状态和网络。
- 节选中的 `model`、`workflow` 没有对应业务证据；`post` 可能对应动态或专栏，但未给出可核实的 MCP 工具与响应，因此均未实现，也没有用空壳冒充数据。
