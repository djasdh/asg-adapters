# kineticist-1dcf900e

## 上游

- 上游项目：`colinize/kineticist-mcp`，MCP 服务名 `com.kineticist/mcp-server`，版本 `1.8.0`。
- 上游说明：Kineticist 是弹球游戏、版本、设计师、游玩场所和 Hype Index 数据库。
- 适配器使用的地址：`https://www.kineticist.com/api/mcp`（Streamable HTTP）。
- 本适配器只绑定原生只读工具 `search`，不调用本地库、账号、收藏、评论、评分或任何写操作。

## 对象与地址

- `game`：弹球游戏条目，地址形如 `kineticist-1dcf900e@game=medieval-madness`。
- `news`：新闻条目，地址形如 `kineticist-1dcf900e@news=<slug>`。
- `place`：游玩场所条目，地址形如 `kineticist-1dcf900e@place=pin-museum`。
- 搜索入口：`gateway.search:kineticist-1dcf900e`，通过上游 `search` 检索并返回上述三类对象的引用。
- 解析对象引用时，适配器把 slug 还原为空格分词，调用 `search`，再按类型和 slug/标题精确匹配；匹配不到时返回 `OBJECT_NOT_FOUND`。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入扩展目录。
2. 将 `gateway.yaml` 中的 `search.sources.kineticist_1dcf900e_search` 和 `extensions.kineticist-1dcf900e` 合并到网关配置。
3. 使用远端 MCP 源，不需要安装 `@kineticist/mcp-server`，也不需要启动本地进程。
4. 该源只绑定 `search` 一个原生工具，适配器其余逻辑均在 `index.mjs` 内完成。

## 凭据要求

- 托管端点 `https://www.kineticist.com/api/mcp` 的公开只读目录能力无需 API Key，本适配器未配置任何密钥或认证头。
-  `@kineticist/mcp-server` 本地 npm 包需要 `KINETICIST_API_KEY`，但本适配器未使用该包；这里不包含、也不要求实际凭据。
- 若未来改用需要认证的私有端点，应由网关通过 `env:变量名` 注入认证头，不能把密钥写入本文件或仓库。

## 未实测与边界

- 当前环境未对上游端点做联网实测；对象是否命中取决于上游 `search` 的实际索引结果。
- 材料给出了 `search` 工具名称与能力说明，但没有给出完整输入/输出 Schema。实现按常见查询参数 `query` 调用，并兼容 `structuredContent`、文本 JSON 以及带完整链接的纯文本行；若上游实际参数名或返回结构不同，搜索或对象解析会失败。
- 领域对象的归属依赖上游结果中的类型字段、标题字段和页面 URL 路径（`/games/`、`/news/`、`/places/` 等）推断；没有可识别 slug 或标题的结果不会生成引用，避免返回不可解析地址。
- 示例中的游戏和场所名称来自公开文档提及的实体；新闻示例使用文档中的栏目名 `this-week-in-pinball` 作为 slug 格式示例，实际是否存在需由 `search` 结果确认。
