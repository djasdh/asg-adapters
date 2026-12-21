# AIDriveLab AI 新闻适配器

## 上游

- 名称：AIDriveLab AI News MCP Server（Remote, No API Key）
- MCP 地址：`https://ainews.pcfox.cn/api/mcp`
- 传输方式：Streamable HTTP，无本地进程、无 npm 包启动步骤
- 文档入口：`https://ainews.pcfox.cn/agent`
- 源码仓库：`https://github.com/aidrivelab/ai-news-mcp`
- 适配器身份：`aidrivelab-ai-news-remote-no-key-5bb71ad8`

## 可寻址对象

| 对象类型 | 地址示例 | 上游工具 | 说明 |
| --- | --- | --- | --- |
| `hot_topics` | `aidrivelab-ai-news-remote-no-key-5bb71ad8@hot_topics=current` | `myhot_get_hot_topics` | 当前 Top 10 热点，条目内嵌在对象数据中 |
| `latest_news` | `aidrivelab-ai-news-remote-no-key-5bb71ad8@latest_news=current` | `myhot_get_latest` | 上游默认时间窗的最新资讯 |
| `briefing` | `aidrivelab-ai-news-remote-no-key-5bb71ad8@briefing=daily` | `myhot_get_daily` | 最新一期日报 |
| `briefing` | `aidrivelab-ai-news-remote-no-key-5bb71ad8@briefing=weekly` | `myhot_get_weekly` | 最新一期周报 |
| `briefing` | `aidrivelab-ai-news-remote-no-key-5bb71ad8@briefing=monthly` | `myhot_get_monthly` | 最新一期月报 |
| `gallery` | `aidrivelab-ai-news-remote-no-key-5bb71ad8@gallery=current` | `myhot_get_pictures` | 最新精选 AI 视觉图库 |

所有地址均可直接冷启动读取，不依赖先前的搜索、工具列表或会话。适配器不传业务参数，由上游返回默认结果；上游返回的对象结构原样保留，若顶层为数组则包装为 `{ "items": [...] }`。

## 部署

1. 使用 `gateway.yaml` 将六个上游原生工具分别绑定为独立 MCP 源，并全部挂载到扩展 `aidrivelab_ai_news_no_key_5bb71ad8`。
2. 网关需要能够通过 HTTPS 访问 `ainews.pcfox.cn`，无需在本地安装或运行上游服务。
3. `asg-extension.json` 声明对象，`index.mjs` 实现地址解析与上游调用；仅使用 `ctx.mcp.call` 只读访问上游。
4. 建议为远端调用保留 30 秒超时；若网络阻断、TLS 失败或上游限流，网关会看到读取错误而不是伪造对象。

## 凭据要求

按所提供文档，该远端 MCP 为免 API Key、免登录、只读服务，因此配置中没有认证头，也不包含任何实际凭据。若上游后续变更访问策略，读取将失败并需要重新评估认证方式。

## 未实测情况与边界

- 本次交付未联网实测 MCP 握手、各工具的实际返回结构、字段名称、速率限制及长期可用性。
- 当前仅暴露文档中可确定为无参或默认调用的工具，以避免猜测参数名。
- 未提供 `myhot_search` 搜索入口：材料没有给出查询参数名和结果字段的 Schema，无法在不猜测接口的前提下保证搜索准确。
- 未暴露单条故事或文章地址、指定日期日报、指定周报、指定月报：材料只说明了这些能力存在，但没有提供 `myhot_get_story` 的公开 ID 参数名，以及日期、周次、月份的参数字段和返回结构。因此文档中的条目 ID 未被用于构造文章地址。
- 热点、最新资讯、图库中的行内条目不是独立可解析地址，故保留在各自对象数据中，不生成可能失效的引用。
- 未绑定 `myhot_search`、`myhot_get_story` 工具；未调用任何写操作。
