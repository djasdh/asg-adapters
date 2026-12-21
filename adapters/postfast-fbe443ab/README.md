# PostFast 只读适配器（postfast-fbe443ab）

本扩展包只暴露只读业务对象：帖文、评论、回复、评论会话和只读集合页。适配器身份为 `postfast-fbe443ab`，平台为 PostFast。所有上游访问都通过 `ctx.mcp.call` 完成，未实现发布、回复、删除、审核、上传或任何写操作。

## 业务输入

调用者只需提交业务地址，无需先获取内部 ID 或自行拼装上游参数：

- `postfast-fbe443ab@post=<postId>`：读取一条指定帖文。
- `postfast-fbe443ab@comment=<conversationId>:<itemId>`：读取某会话中的一条入站评论。
- `postfast-fbe443ab@answer=<conversationId>:<itemId>`：读取某会话中的一条出站回复。
- `postfast-fbe443ab@conversation=<conversationId>`：读取一个评论会话。
- `postfast-fbe443ab@collection=posts:page:<n>`：读取帖文集合的一页。
- `postfast-fbe443ab@collection=conversations:page:<n>`：读取评论会话集合的一页。
- `postfast-fbe443ab@collection=comments:<conversationId>:page:<n>`：读取某会话的评论集合页。
- `postfast-fbe443ab@collection=answers:<conversationId>:page:<n>`：读取某会话的回复集合页。

单个对象地址中的 UUID 与冒号均为上游可接受的标识格式。集合页使用从 0 开始的页码。地址不合法时抛出 `OBJECT_INVALID_REF`；对象不存在时抛出 `OBJECT_NOT_FOUND`；凭据或权限失败时抛出 `OBJECT_AUTH_REQUIRED`；其他上游错误抛出 `OBJECT_UPSTREAM_ERROR`。

## 业务输出

- 单个对象返回 `{ type, data, links? }`。`data` 保留上游返回的对应对象字段，不在适配器内重写业务字段。
- 集合返回 `{ type: "collection", data: { items }, links? }`，其中 `items` 为 `{ ref, text? }` 引用记录数组。
- `links` 只给出关联对象或后续页地址，不预取关联内容。帖文集合和会话集合通过 `links.next` / `links.prev` 翻页；评论和回复集合按所属会话翻页；会话对象通过 `links.comments`、`links.answers` 指向对应集合页；评论和回复通过 `links.conversation` 返回所属会话。
- `text` 只是候选项摘要，优先取上游正文或预览文本，缺失时退回对象 ID。

## 上游工具与中间转换

| 业务能力 | 上游只读工具 | 必要转换 |
| --- | --- | --- |
| `post` | `list_posts` | 将业务地址中的 UUID 放入 `ids`，并以 `page: 0, limit: 1` 精确读取后按 ID 匹配，未找到即报错，不取近似项。 |
| `post` 集合 | `list_posts` | 传入页码和每页数量，读取上游分页数据并生成 `post` 引用记录。 |
| `conversation` | `get_inbox_conversation` | 将业务地址中的会话 UUID 作为 `id` 读取；上游返回 `null` 时抛出未找到。 |
| `conversation` 集合 | `list_inbox_conversations` | 传入页码和每页数量，读取会话并生成 `conversation` 引用。 |
| `comment` | `list_inbox_items` | 业务地址同时携带会话 ID 与条目 ID；适配器在指定会话内按页扫描条目并按 ID 精确匹配，最后要求 `direction` 为 `INBOUND`。 |
| `answer` | `list_inbox_items` | 与评论相同，但要求 `direction` 为 `OUTBOUND`。 |
| `comment` / `answer` 集合 | `list_inbox_items` | 读取指定会话的一页条目，按 `INBOUND` 或 `OUTBOUND` 过滤后分别生成评论或回复引用。 |

说明：

1. 上游没有独立的“回复”实体或单独的 `get_answer` 工具；依据 `list_inbox_items` 的接口说明，会话条目包含评论和通过 PostFast 发出的回复，并以 `direction` 区分 `INBOUND` 与 `OUTBOUND`。因此本适配器把 `answer` 定义为 `OUTBOUND` 条目。
2. 评论和回复的单项读取最多扫描 200 页上游条目（每页 50 条）；超出后仍未找到则按 `OBJECT_NOT_FOUND` 处理，以避免失控循环。
3. 上游未返回 `pageInfo.hasNextPage` 或总数时，满页即视为可能还有下一页；这是分页兜底，不会预取下一页内容。
4. 适配器不提供搜索能力：提供的上游证据中没有文本搜索工具或查询参数，因此未声明 `provides: ["search"]`，也未导出搜索运行时。

## 部署

`gateway.yaml` 为四个原生只读工具分别建立独立的私有 `mcp` 源，并使用 `adapter_only: true`，全部放入 `postfast-fbe443ab` 的 `mcp_sources`。启动方式使用任务提供的 npm 包：

- 命令：`npx`
- 参数：`-y postfast@0.19.0`
- 传输：`stdio`

部署时需要把 `POSTFAST_API_KEY` 注入网关进程环境；`gateway.yaml` 中仅使用 `env:POSTFAST_API_KEY` 占位，不包含真实密钥。四个源实例都必须能够取得同一工作区的有效密钥。

## 凭据要求

PostFast 的读取需要工作区凭据。任务提供的官方 npm 包通过 `POSTFAST_API_KEY` 读取工作区数据；该密钥应具有至少以下读取范围（具体授权由 PostFast 工作区密钥的实际权限决定）：

- `posts:read`：读取帖文。
- `inbox:read`：读取评论会话、会话详情和会话条目。

远端服务还支持 `Authorization: Bearer <workspace API key>` 或 OAuth 登录，但本扩展包选择 stdio 方式，不依赖浏览器 OAuth 会话。没有有效凭据时，上游调用会失败并转为 `OBJECT_AUTH_REQUIRED` 或 `OBJECT_UPSTREAM_ERROR`，不会返回空壳对象。

## 未实测与示例说明

- 编写环境中没有可用的 PostFast 工作区凭据，因此未对真实工作区执行联机读取测试，也未验证具体账号下的帖文、会话和条目权限差异。
- 实现依据是任务提供的工具名称、输入 Schema、工具说明及仓库片段中可见的响应读取方式；对上游响应采用 `structuredContent` 优先、文本 JSON 回退的解析方式，并对 `{ data: [...] }` 等分页包装做兼容。
- manifest 中单项对象的 UUID 示例仅表示合法地址格式；实际读取时必须替换为当前工作区中真实存在的 `postId`、`conversationId` 或 `itemId`。集合示例 `posts:page:0`、`conversations:page:0` 可直接请求第一页，但同样需要有效凭据。
- 单项评论或回复必须同时提供会话 ID 和条目 ID；如果只给出条目 ID，无法按上游接口定位，适配器不会猜测会话。
