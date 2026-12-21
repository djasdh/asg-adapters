# CZB News 单源适配器

适配器 ID：`czb-news-21e95d18`

## 上游

- 服务：CZB News MCP Server 1.1.0
- 地址：`https://news.czb.com/mcp`
- 传输：Streamable HTTP
- 仓库：<https://github.com/czblabs/czb-news-mcp>
- 文档与条款：<https://news.czb.com/en/api>
- 上游为只读服务；本适配器只调用读取类工具。

## 凭据要求

调用任何上游工具都需要 API Key。连接服务器和列出工具不需要 Key，但实际调用 `latest_reports`、`list_topics`、`latest_onchain_alerts`、`search_articles`、`get_article` 时需要。

- 通过请求头 `X-API-Key` 发送，或按上游说明使用 `Authorization: Bearer <key>`。
- 免费 Key 需使用 CZB 账号登录 <https://news.czb.com/en/api> 后创建，每个账号最多 3 个。
- 网关配置中只使用环境变量占位：`env:CZB_NEWS_API_KEY`。部署时设置 `CZB_NEWS_API_KEY`，不要把真实 Key 写入仓库或 URL。
- 上游限制为每账号每分钟 60 次、每天 5,000 次。

## 部署

1. 在 ASG 网关环境中设置 `CZB_NEWS_API_KEY`。
2. 加载 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 片段。
3. `gateway.yaml` 为每个原生工具分别绑定一个 MCP 实例，全部放在 `extensions.czb-news-21e95d18.mcp_sources` 下；传输使用远端 HTTP，不需要本地 npm 包或启动命令。

## 可读取对象

| 地址 | 类型 | 上游工具 | 说明 |
|---|---|---|---|
| `czb-news-21e95d18@briefs` | `briefs` | `latest_reports` | 最新晨报、周报和月报摘要 |
| `czb-news-21e95d18@topics` | `topics` | `list_topics` | 报道主题列表 |
| `czb-news-21e95d18@alerts` | `alerts` | `latest_onchain_alerts` | 最新链上警报 |
| `czb-news-21e95d18@article=<id>` | `article` | `get_article` | 按文章或报告 ID 读取单篇内容及来源 |

`briefs`、`topics`、`alerts` 都是固定地址，可直接冷启动读取。`article` 需要上游文章 ID；实际 ID 从搜索结果返回的 `ref` 中获取，适配器负责解码和类型转换。

## 搜索

搜索入口 ID：`gateway.search:czb-news-21e95d18`。

搜索使用 `search_articles` 的 `query` 关键词参数，只传材料中可确认的查询词，不额外传递未确认的筛选参数。返回条数在本地按照 `recallLimit` 截断。每条结果转换为 `czb-news-21e95d18@article=<id>` 引用，文本为单行标题与摘要。没有可用 ID 的结果会被丢弃，不生成无法解析的引用。

## 未实测说明

- 本文档依据上游仓库公开说明和 MCP Registry 元数据编写，未使用真实 API Key 执行端到端调用。
- 上游工具的实际 `structuredContent` 字段布局未在材料中给出；适配器兼容 `structuredContent`、JSON 文本和纯文本内容，并校验空响应与工具错误。
- 搜索响应数组可能位于 `articles`、`items`、`results` 或 `data` 字段；若上游实际结构不同，搜索会返回空结果而不是伪造引用。
- `article=123` 仅是 manifest 中的地址格式示例，不代表已验证存在的文章 ID；请使用搜索结果实际返回的引用。
- 缺少 Key、Key 无效或权限失败会表现为读取错误，并映射为 `OBJECT_AUTH_REQUIRED`；上游明确返回不存在时映射为 `OBJECT_NOT_FOUND`。
