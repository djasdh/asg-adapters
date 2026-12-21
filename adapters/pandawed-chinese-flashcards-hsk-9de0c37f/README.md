# Pandawed 中文文章适配器

## 上游与地址

- 上游：Pandawed（`ru.pandawed/pandawed`），面向俄语学习者的中文与 HSK 学习服务。
- MCP 地址：`https://mcp.pandawed.ru/mcp`，Streamable HTTP。
- 版本依据：上游清单版本 `0.3.0`，清单修订 `ae27f564ec12e60f103e6b3d6b3253ae8f87b37c`。
- 适配器 ID：`pandawed-chinese-flashcards-hsk-9de0c37f`。

## 提供的能力

- `article`：通过 `get_article` 按 slug 读取文章；也支持 `query:<关键词>` 形式，此时先调用 `search_articles`，再读取首篇带 slug 的结果。示例 `pandawed@article=query:%D1%82%D0%BE%D0%BD%D1%8B` 查询俄语“声调”，依据是上游 README 明确说明博客中有关于声调的文章。
- `collection`：`pandawed@articles=all` 调用 `list_articles`，返回文章引用记录。
- 搜索：`gateway.search:pandawed-chinese-flashcards-hsk-9de0c37f` 调用 `search_articles`，最多按 `recallLimit` 返回 30 条带 slug 的文章引用。

只读，不调用任何写操作。

## 部署

将 `gateway.yaml` 片段合并到网关配置。上游是远端 HTTP MCP，无需本地安装包。每个原生工具分别绑定为一个来源，扩展键名使用下划线形式 `pandawed_chinese_flashcards_hsk_9de0c37f`。

## 凭据要求

上游 README 说明所有工具公开、无需授权，因此配置中没有认证头。若未来上游改为需要登录，适配器会把上游的鉴权错误映射为 `OBJECT_AUTH_REQUIRED`，此时需要在网关配置中按环境变量补充凭据。本文件不包含任何实际凭据。

## 未实测与限制

- 未对 `https://mcp.pandawed.ru/mcp` 做实时调用，也未取得工具的完整输入输出 Schema。
- 工具名与参数 `get_article` 的 `slug`、`search_articles` 的 `query`、`list_articles` 无参数，均来自上游 README；文章列表与搜索结果的字段结构未给出，因此实现对数组字段和常见包装字段做了防御式解析。
- 无法从现有材料确认具体文章 slug，所以只提供基于 README 所述“声调文章”的查询式示例，没有编造 slug。
- 上游分页能力未在材料中说明，列表和搜索均不生成翻页链接。
- 若上游响应格式与解析假设不符，会返回错误而不是构造占位对象。
