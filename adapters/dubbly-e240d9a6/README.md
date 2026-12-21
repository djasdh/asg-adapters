# Dubbly 单源适配器（dubbly-e240d9a6）

## 上游与地址

- 上游服务：Dubbly，注册名 `ai.dubbly/dubbly`，修订 `664bc2dbac629e622a58290a2f1a9ea7180a5498`。
- MCP 地址：`https://dubbly.ai/api/mcp`，传输方式为 Streamable HTTP。
- 凭据要求：无需 API Key、账号或 Cookie。上游文档给出的限制为每 IP 每分钟 30 次工具调用。
- 适配器仅调用只读工具：`search_podcasts`、`list_episodes`、`get_episode`、`get_transcript`。网关中另外绑定了 `list_languages`，适配器代码未使用它。
- 所有上游调用都通过 `ctx.mcp.call`，并传入 `gateway.yaml` 中的 MCP source 键名。

## 对象与引用

| 类型 | 引用格式 | 说明 |
|---|---|---|
| `podcast` | `dubbly-e240d9a6@podcast=<URL 编码的节目标题>[?offset=<非负整数>]` | 先用 `search_podcasts` 按标题找到节目和 `podcast_id`，再调用 `list_episodes`。`offset` 用于翻页，每页 20 条。示例：`dubbly-e240d9a6@podcast=Hard%20Fork` |
| `episode` | `dubbly-e240d9a6@episode=<episode_id>` | 调用 `get_episode`，返回详情、已配音语言和收听链接。示例来自上游 README 的命令行示例：`dubbly-e240d9a6@episode=a1434243584_f1291de0a0` |
| `transcript` | `dubbly-e240d9a6@transcript=<episode_id>[?language=<语言代码>&offset=<非负整数>]` | 调用 `get_transcript`，默认返回原文与已配音译文，每页 120 行。`language` 可取 `zh`、`zh-Hant`、`ja`、`ko`、`de`、`fr`、`es`、`it`、`ru`、`ar`。示例：`dubbly-e240d9a6@transcript=a1434243584_f1291de0a0?language=zh` |

`episode` 和 `transcript` 的 ID 直接来自上游，不需要先执行搜索即可解析。`podcast` 的标题是人类可读标识，解析时依赖 `search_podcasts` 能返回匹配节目；优先精确匹配规范化后的标题，否则接受标题包含关系。节目改名或搜索不可用时，旧标题地址可能失效，建议使用搜索结果返回的引用。

上游工具分页按每页 20 条单集或 120 行逐字稿工作。适配器优先读取 `has_more`、`next_offset` 等字段；若上游未提供，则根据本页条数是否达到页大小推断下一页。`links.next`、`links.prev` 仍指向本适配器可解析的对象地址，翻到空页不会报错，只返回空数据。

## 搜索

入口导出 `engine`，提供 `gateway.search:dubbly-e240d9a6`。搜索调用 `search_podcasts`，将返回的播客和单集转换成 `dubbly-e240d9a6@podcast=...` 或 `dubbly-e240d9a6@episode=...` 引用，文本压成单行。`recallLimit` 会被限制在 1–50，未提供时默认 10。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 放入同一适配器目录；`entry` 指向 `index.mjs`。
2. 将 `gateway.yaml` 中的 `search.sources` 和 `extensions.dubbly-e240d9a6` 合并进网关配置。它是远端 HTTP MCP，不需要 `npx` 或本地安装包。
3. 适配器不需要环境变量。`gateway.yaml` 中也没有密钥占位符。

## 未实测说明

- 生成时未向 `https://dubbly.ai/api/mcp` 发起真实请求，因此未验证线上服务当前可达性、速率限制状态或示例数据是否已变化。
- 上游 README 只列出工具名、参数和返回内容概述，没有给出完整 JSON Schema。代码对常见字段名（如 `episode_id`、`podcast_id`、`title`、`languages`、`lines`、`has_more`）做了兼容解析；若实际响应使用不同字段，需要按真实响应调整。
- 单集示例 `a1434243584_f1291de0a0` 与中文逐字稿示例来自上游 README 的命令行示例；播客示例 `Hard Fork` 来自 README 的示例提示，均未在本次生成中联网核验。
- 播客按标题解析是 README 未提供节目 ID 情况下的折中方案，不是上游官方标识；需要稳定标识时应从搜索结果中取得并沿用完整引用。
- 逐字稿翻页推断依赖文档给出的“120 行一页”；若上游实际页大小变化或只在特定结果中返回分页元数据，`links.next` 的覆盖范围可能不同。
