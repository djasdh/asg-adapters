# Gallery Magazine 适配器

## 上游与地址

- 上游：Gallery Magazine（`je.gallery/gallery-magazine`），仓库 `factoryjersey/Gallery`。
- MCP 地址：`https://gallery.je/mcp`，传输方式为 Streamable HTTP。
- 适配器标识：`gallery-magazine-f0286a50`，与平台身份分开，不包含平台凭据。

## 对象与地址

- `gallery-magazine-f0286a50@article=<id>`：单篇文章。
- `gallery-magazine-f0286a50@issue=<id>`：单个印刷刊期。
- `gallery-magazine-f0286a50@articles=<page>`：文章分页集合，页码从 1 开始。
- `gallery-magazine-f0286a50@issues=<page>`：印刷刊期分页集合，页码从 1 开始。

集合地址返回 `items` 引用记录及 `next`、`prev` 分页链接。未提供搜索入口：材料没有给出可验证的搜索工具或搜索参数，因此 `provides` 为空，不虚构搜索能力。

## 部署

将 `gateway.yaml` 片段并入网关配置，扩展 `gallery-magazine-f0286a50` 引用四个只读 MCP 工具来源。`index.mjs` 只通过 `ctx.mcp.call` 调用网关绑定的来源，不直接访问 HTTP，也不调用任何写操作。

## 凭据要求

注册表声明的远程地址没有鉴权要求，配置中未设置认证头，也未包含实际凭据。若实际部署时上游要求认证，需在 `gateway.yaml` 的 `transport.headers` 中使用 `env:变量名` 占位注入，不能写入真实密钥。

## 未实测情况

本适配器未进行联网实测。现有材料只包含注册表元数据和仓库文件片段，没有提供上游 `tools/list` 结果或各工具入参 Schema，因此以下内容尚未验证：

- 原生工具名 `get_article`、`list_articles`、`get_issue`、`list_issues`。
- 单条读取参数 `slug`、`number`，以及列表参数 `limit`、`offset`。
- 响应包装字段 `article`、`issue`、`articles`、`issues`、`data` 和分页总数 `total`、`totalCount`、`count`。
- 无凭据访问是否成功，以及真实文章和刊期的标识形式与示例值。

部署前应使用 MCP Inspector 或网关调试工具核对上游工具清单和参数；若命名不一致，需同步调整 `gateway.yaml` 的 `tool` 字段与 `index.mjs` 的 `SOURCES`、参数构造和响应解析。
