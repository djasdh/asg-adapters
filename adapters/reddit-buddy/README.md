# reddit-buddy

把上游 `karanb192/reddit-mcp-buddy` 的 Reddit 读取能力映射为 ASG 的 `post`、`comment` 对象，并提供基于 `search_reddit` 的搜索入口。适配器只读，不调用发帖、评论等写操作。

## 上游与版本

- 仓库：`karanb192/reddit-mcp-buddy`
- 固定版本：npm `reddit-mcp-buddy@1.4.2`
- 材料中记录的提交：`2a635285fe4f4189cb8213915f61dfb65324df6b`
- 启动方式：本地 `npx -y reddit-mcp-buddy@1.4.2`，默认使用 stdio
- 使用的原生工具：`get_post_details`、`search_reddit`
- 网关绑定名：`reddit_buddy_get_post_details`、`reddit_buddy_search_reddit`

## 凭据与可用性

不要在本文件、manifest 或 gateway 片段中写入实际凭据；gateway 仅通过 `env:REDDIT_CLIENT_ID`、`env:REDDIT_CLIENT_SECRET` 引用运行环境变量。

按上游 README 的说明：

- 必须提供已获批准且已登记的 Reddit API 应用凭据，即 `REDDIT_CLIENT_ID` 和 `REDDIT_CLIENT_SECRET`。
- Reddit 已停止接受新的公共 API 访问申请；上游原先唯一可无凭据读取的 RSS 支持也已按计划结束。
- 因此本项目没有可用的无凭据读取示例。未配置凭据时，对象解析会以 `OBJECT_AUTH_REQUIRED` 失败；搜索会返回 `ok:false` 和包含上游失败原因的错误。
- 本适配器不能代为申请、注册或批准 Reddit API 访问。

## 对象与地址

### post

地址是 Reddit 帖文 URL，适配器规范化到 `https://www.reddit.com/.../comments/<postId>/...`：

```text
reddit-buddy@post=https://www.reddit.com/r/redditdev/comments/1wubcvf/moving_data_api_apps_to_the_developer_platform/
```

`resolve` 使用 `get_post_details`，参数为规范化后的帖文 URL。上游返回的帖文对象作为 `data`，并移除内联的 `comments` 字段，避免与独立 `comment` 对象重复。

### comment

地址由所属帖文 URL 加 `comment/<commentId>/` 构成：

```text
reddit-buddy@comment=https://www.reddit.com/r/redditdev/comments/1wubcvf/moving_data_api_apps_to_the_developer_platform/comment/abc123/
```

示例中的评论 ID 仅用于展示可解析格式，不代表真实存在的评论；实际引用必须使用上游响应中的评论 ID。

`resolve` 通过 `get_post_details` 读取整个帖文及评论，再按 `id` 或 `t2_<id>` 形式的 fullname 查找目标评论。找到后返回评论对象，并附带：

```json
{
  "links": {
    "post": {
      "ref": "reddit-buddy@post=<所属帖文 URL>",
      "text": "<帖文标题>"
    }
  }
}
```

评论删除、不在返回的评论树中或上游未返回该评论时，抛出 `OBJECT_NOT_FOUND`。

## 搜索

入口导出 `engine`，ID 为 `gateway.search:reddit-buddy`，对应 manifest 的 `provides:["search"]`。搜索直接调用 `search_reddit`，只传 `query` 和取消信号；结果按 `options.recallLimit` 截取，不自行扩展上游不支持的过滤参数。

搜索只返回能从上游结果中取得帖文 ID/链接的条目，每条为单行：

- `ref`：可再次 `fetch` 的 `reddit-buddy@post=...` 引用，优先取上游 `permalink`，其次取 Reddit 域内的 `url`，最后才用上游提供的 `id` 和 `subreddit` 构造帖文 URL。
- `text`：由上游返回的标题、subreddit、作者、分数、评论数和正文摘要拼成的单行文本。

没有凭据、上游报错、超时、取消或响应无法解析时返回：

```json
{"ok":false,"latencyMs":0,"error":{"kind":"api","message":"失败原因"}}
```

## 解析假设与限制

- `resolve` 只接受 `https://` 的 Reddit 帖文/评论 URL；带查询参数或 fragment 的链接会被规范化；其他域、未知路径或伪造形态会抛出 `OBJECT_INVALID_REF`。
- 适配器优先读取 MCP 的 `structuredContent`，否则把文本内容按 JSON 解析（支持围栏 JSON 和前后带少量说明文字的对象）。如果上游只返回供人阅读的 Markdown/纯文本，无法可靠还原帖文和评论字段，会以 `UPSTREAM_INVALID_RESPONSE` 失败；不会把纯文本包装成空壳对象。
- 评论定位需要上游返回评论的 `id` 或 `name`（`t2_...`）；上游若省略这些字段，评论对象无法被冷启动寻址。
- 搜索只做客户端截取，不实现跨页翻页；返回条数还受上游 `search_reddit` 自身默认限制影响。
- 所有调用都经由网关绑定源 `ctx.mcp.call`，不直接访问 Reddit HTTP 接口，不调用任何写工具。
- `get_post_details` 的 `url` 参数和 `search_reddit` 的 `query` 参数依据上游 README 的工具说明设置；没有额外的未证实参数。

## 部署

在 ASG 网关中使用所附 `gateway.yaml` 片段：两个原生工具各自绑定为独立 MCP 源，均通过 `npx` 启动 stdio 进程；凭据由部署环境注入。无需单独部署公网服务，也没有公开 HTTP URL。

本适配器未在真实 Reddit API 上实测：编写材料中没有可用的已批准凭据，也没有上游工具的实际响应样本。已验证的仅是地址解析、错误处理和 JSON 映射逻辑；上线前需在具备已批准 Reddit 应用凭据和可用上游版本的环境中核对真实响应字段、凭据错误文案及搜索结果的 JSON 形态。
