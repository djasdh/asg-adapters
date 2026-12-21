# championsport-ug-de11361d

## 上游与地址

- 上游服务：ChampionSport.ug MCP，注册名 `ug.championsport/sports-news`。
- 远端地址：`https://championsport.ug/api/mcp`。
- 协议：Streamable HTTP，JSON-RPC 2.0，只读服务。
- 上游仓库：`https://github.com/jansmolka99-arch/championsport-ug-mcp`。
- 凭据：上游说明声明无需登录，本适配器不配置任何密钥或请求头。若上游后续改为鉴权，应在网关传输配置中使用 `env:变量名` 注入，不要把实际密钥写入文件。

## 提供的对象

- `championsport-ug-de11361d@news=<slug>`：按文章 slug 读取一篇新闻。
- `championsport-ug-de11361d@news=latest`：便捷别名，先读取最新文章列表，再按首篇文章的 slug 读取正文；它不是稳定的文章主键，同一地址随时间可能返回不同文章。
- `championsport-ug-de11361d@table=upl`：读取乌干达超级联赛当前积分榜。
- `championsport-ug-de11361d@latest=news`：最新文章集合，条目引用 `news` 对象。

## 工具映射

- `get_article` 绑定为 `championsport_ug_de11361d_get_article`，参数为 `{ slug }`。
- `list_latest_articles` 绑定为 `championsport_ug_de11361d_list_latest_articles`，无参数调用。
- `get_upl_table` 绑定为 `championsport_ug_de11361d_get_upl_table`，无参数调用。

所有调用均为只读。对象解析优先读取 MCP `structuredContent`，否则解析文本内容中的 JSON。`news` 结果若包在 `article` 字段内会被拆出；积分榜若包在 `table` 字段内会被拆出。文章列表支持常见字段及从链接路径提取 slug。

## 部署

1. 将本目录放入 ASG 网关的扩展目录，保留 `asg-extension.json` 与 `index.mjs`。
2. 将 `gateway.yaml` 中的 `search.sources` 和 `extensions` 片段合并到网关配置。
3. 无需安装 npm 依赖；适配器只通过 `ctx.mcp.call` 访问网关绑定的三个上游工具。

## 未实测与限制

- 编写时未联网实测该上游版本；仅依据给定 README 中的工具名称、用途和远端地址实现。
- 上游未提供 `get_article`、`list_latest_articles`、`get_upl_table` 的完整输入输出 Schema。当前按文档语义使用 `slug` 参数，并对无参数工具传空对象；若实际 Schema 不同，调用会返回 `UPSTREAM_ERROR`。
- `search_articles` 的查询参数名未在材料中给出，因此没有声明搜索能力，也没有猜测参数。`get_fixtures`、`get_results`、`get_match`、`get_team` 等未在本适配器中暴露。
- 上游错误文本包含鉴权、未授权、401 或 403 时映射为 `OBJECT_AUTH_REQUIRED`；包含未找到、404 等时映射为 `OBJECT_NOT_FOUND`；其余错误及格式异常映射为 `UPSTREAM_ERROR`。
