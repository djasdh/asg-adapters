# HenryCrawl YouTube 适配器（henrycrawl-youtube-42db8655）

## 上游

- 上游项目：`tidyware-app/henrycrawl-youtube-mcp`（HenryCrawl YouTube MCP）。
- MCP 端点：`https://henrycrawl-ecommerce-mcp.henrycrawl.workers.dev/mcp`，Streamable HTTP。
- 上游能力：`youtube_comments` 读取公开评论及回复，`youtube_transcript` 读取公开字幕，`account_usage` 查询当月 credit。
- 本适配器只读，仅绑定以上三个工具，不调用任何写操作。

## 地址与对象

地址前缀为 `henrycrawl-youtube-42db8655@`：

| 对象 | 地址格式 | 实现行为 |
| --- | --- | --- |
| `transcript` | `henrycrawl-youtube-42db8655@transcript=dQw4w9WgXcQ` | 将 11 位视频 ID 转为 `https://www.youtube.com/watch?v=<ID>`，调用 `youtube_transcript`，传 `url` 和 `max_results: 1`。 |
| `comments` | `henrycrawl-youtube-42db8655@comments=dQw4w9WgXcQ` | 将视频 ID 转为观看地址，调用 `youtube_comments`，传 `url`、`max_results: 100`、`sort: "top"`。 |
| `usage` | `henrycrawl-youtube-42db8655@usage=current` | 调用 `account_usage`，不传参数，可免费检查许可和剩余 credit。 |

- 返回的 `data` 是上游 JSON 对象原文，仅做对象类型校验，不改写字段。
- 评论最多约 500 条且上游不提供分页，因此未实现翻页；默认取前 100 条热门评论，以控制耗时和 credit。
- 上游文档说明：每 100 条评论计 1 个 credit，每条字幕计 1 个 credit，空结果或失败不计费；credit 按 UTC 自然月重置。未被当前套餐包含的工具调用不会成功。
- 未声明搜索能力和对象间链接，因为上游材料未提供可查证的搜索工具或独立评论/视频对象接口。

## 部署

1. 将 `index.mjs`、`asg-extension.json` 与网关片段一起部署。
2. 在网关进程环境中设置 `HENRYCRAWL_AUTH`，值必须是完整的 `Bearer <许可密钥>`，例如形态为 `Bearer HENRY-…`。不要把真实密钥写入仓库或 `gateway.yaml`。
3. 将 `gateway.yaml` 片段合并到网关配置，重启网关后使用上表地址访问。
4. 上游端点由多个套餐共用，`tools/list` 可能列出其他套餐工具；本适配器只调用上述三个工具，是否可用取决于所购套餐。

## 凭据与限制

- 所有数据对象都需要凭据。`account_usage` 虽然不计 credit，但仍需有效许可密钥。材料中没有任何可无凭据读取的业务示例。
- 许可密钥由 HenryCrawl 的付费套餐提供；材料标明 YouTube API 套餐为 9 美元/月、包含 1,000 credits。免费无密钥方式仅能查看工具列表，不能读取业务数据。
- 上游要求通过 `Authorization: Bearer <key>`、`X-API-Key` 或 URL 参数传递密钥；本适配器只使用 `Authorization` 请求头，并通过 `env:` 占位注入。
- 未实现搜索、频道/播放列表批量字幕、实时聊天或社区帖子，因为材料未给出足够接口证据或明确不支持。

## 未实测情况

本次交付未连接真实上游，也未持有有效许可进行联调，因此以下内容仍需用真实密钥验证：

- `youtube_transcript` 的视频参数名按上游说明推断为 `url`，并传入已文档化的 `max_results: 1`；其准确入参 Schema 尚未通过 `tools/list` 实测。
- 上游三个工具的响应外层结构尚未实测；代码兼容 MCP `structuredContent` 或首个文本内容为 JSON 对象两种形式，若上游实际返回数组或其他包装结构，需要按真实响应调整验证与解包逻辑。
- 授权失败、套餐不匹配、credit 耗尽等错误文本尚未逐一实测；当前通过错误文本关键词区分 `OBJECT_AUTH_REQUIRED` 与通用上游错误。
- `timeout_ms` 为保守配置：评论 100 条约需 10 秒，字幕时长未给出上限，30 秒可能不足以覆盖极长字幕。
