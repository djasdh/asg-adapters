# xiaohongshu-xpzouying

## 上游与版本

- 上游项目：`xpzouying/xiaohongshu-mcp`
- 固定提交：`7f0fe84a319b66d4226d9a71373406b663ffe67c`
- 平台：小红书 `xiaohongshu.com`
- 适配器 ID：`xiaohongshu-xpzouying`

本适配器只读，只调用上游的两个原生 MCP 工具：

- `search_feeds`：按关键词搜索笔记，用于搜索入口。
- `get_feed_detail`：读取笔记详情与评论，用于解析 `post` 和 `comment` 对象。

不发帖、不评论、不回复、不点赞、不收藏，也不调用通知或账号资料工具。

## 上游地址与部署

上游是常驻 HTTP MCP 服务，默认监听 `:18060`，MCP 地址为：

```text
http://127.0.0.1:18060/mcp
```

需要先部署并启动上游，再启动网关。Docker 启动示例：

```bash
docker run -d \
  --name xiaohongshu-mcp \
  -p 127.0.0.1:18060:18060 \
  -v "$PWD/cookies:/app/cookies" \
  xpzouying/xiaohongshu-mcp
```

上游首次使用必须完成小红书登录，登录态保存在 cookies 目录。登录方式、扫码入口和容器内 cookies 路径请以上游项目当前文档为准。上游启动时也可以设置 `AUTH_TOKEN`；若启用，需要按上游要求配置网关的 `headers`，且只能使用 `env:变量名` 占位。本适配器默认配置未启用鉴权请求头，适合仅监听本机的部署。

## 凭据要求

- 搜索与笔记详情都要求上游已有有效的小红书登录态，没有无需凭据即可读取的公开示例。
- 笔记详情工具要求同时提供 `feed_id` 和 `xsec_token`，因此 `post` 地址中同时携带这两个值；`comment` 地址再追加评论 ID。`xsec_token` 不是账号密码，但来自搜索结果或上游响应，应避免公开传播。
- 不要把账号密码、cookies、`AUTH_TOKEN` 或真实 `xsec_token` 写入配置文件或仓库。

## 对象与地址

### post

```text
xiaohongshu-xpzouying@post=<feed_id>|<urlencoded_xsec_token>
```

示例仅展示格式，其中令牌为占位文本，不是真实可用令牌：

```text
xiaohongshu-xpzouying@post=66c1a2b3d4e5f6a7b8c9d0e1|EXAMPLE_XSEC_TOKEN
```

解析时调用 `get_feed_detail`，请求参数为：

```json
{
  "feed_id": "<feed_id>",
  "xsec_token": "<xsec_token>",
  "load_all_comments": true,
  "limit": 20
}
```

返回 `data` 为上游笔记详情对象。若详情中存在可识别评论，返回的 `links` 会为每条评论生成 `comment_<评论ID>` 引用；评论过多或未展开的子评论可能不在本次结果中。

### comment

```text
xiaohongshu-xpzouying@comment=<feed_id>|<urlencoded_xsec_token>|<comment_id>
```

示例：

```text
xiaohongshu-xpzouying@comment=66c1a2b3d4e5f6a7b8c9d0e1|EXAMPLE_XSEC_TOKEN|66c1a2b3d4e5f6a7b8c9d0e2
```

上游没有单独的评论读取工具。解析评论时会读取所属笔记详情，并在已加载的评论及子评论中按评论 ID 查找；找到后返回原始评论对象，并通过 `links.post` 关联回所属笔记。若评论不在本次加载范围内，则返回 `OBJECT_NOT_FOUND`。

## 搜索

搜索入口 ID：`gateway.search:xiaohongshu-xpzouying`。

调用 `search_feeds`，只传 `keyword`。从搜索结果中提取笔记 ID、`xsec_token`、标题、摘要、作者和互动数，生成单行文本及可直接解析的 `post` 引用。缺少 `feed_id` 或 `xsec_token` 的条目不会生成引用。上游需要登录；未登录或登录过期时搜索返回失败结果并附带上游错误信息。

## 错误与限制

- 地址格式错误：`OBJECT_INVALID_REF`。
- 上游提示未登录、登录过期、cookie 无效或未授权：`OBJECT_AUTH_REQUIRED`。
- 上游提示对象不存在、已删除或评论未在当前详情中找到：`OBJECT_NOT_FOUND`。
- 其他上游错误或无法解析的响应直接抛错，不把工具错误包装成对象。

## 未实测说明

本适配器未连接真实小红书账号和运行中的上游服务进行端到端实测。以下内容需要部署后验证：

1. 上游实际只读工具名称是否为 `search_feeds` 与 `get_feed_detail`，以及 `/mcp` 路径是否与当前版本一致。
2. 搜索与笔记详情响应文本的实际 JSON 层级；实现已兼容常见字段与嵌套数组，但仍可能随上游版本变化。
3. 真实 `xsec_token` 的字符集与编码；实现会对地址各段做 URL 编解码，生成引用时自动编码。
4. 评论在详情响应中的字段名、子评论展开范围，以及 `load_all_comments`、`limit` 在目标版本中的实际行为。
5. 启用 `AUTH_TOKEN` 时上游要求的请求头格式。
