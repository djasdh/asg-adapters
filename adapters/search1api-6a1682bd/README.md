# Search1API 适配器（search1api-6a1682bd）

## 上游

- 上游仓库：`superagents-lab/search1api-mcp`，材料给出的 revision 为 `c23449ac06d6852a4f5abed8fd8815568ae1ecf4`。
- 远端 MCP 地址：`https://mcp.search1api.com/mcp`，传输方式为 Streamable HTTP。
- 上游包：`search1api-mcp`，注册信息版本为 `0.20.0`，仓库内 `package.json` 版本为 `0.20.1`。
- 本适配器只调用只读数据工具：`search`、`news`、`crawl`。不调用 `render_results`、提交反馈或任何写操作。

## 已实现的对象与搜索

- `news`，地址格式：`search1api-6a1682bd@news=<encodeURIComponent(query)>`。调用上游 `news`，按查询词返回新闻集合；集合项为 `article` 引用。上游 `NewsArgs` 没有分页字段，因此不提供 `next`/`prev`。
- `article`，地址格式：`search1api-6a1682bd@article=<base64url(URL)>`。地址中保存 http/https URL，解析时调用上游 `crawl` 读取网页正文、摘要或高亮片段。`news` 的每个结果都指向该对象，也可单独用冷启动地址读取。
- 搜索入口：`gateway.search:search1api-6a1682bd`。调用上游 `search`，把返回的网页结果转成 `article` 引用；`recallLimit` 被限制在 1 至 50。

材料没有给出 `maps`、`trending` 等工具可核实的入参和返回 Schema，因此没有猜测实现 `map`、`place`、`trend`。如后续补充这些工具的完整 Schema，可再扩展。

## 部署

1. 将本目录放入 ASG 扩展目录，确保 `asg-extension.json`、`index.mjs` 与网关配置一起加载。
2. 把 `gateway.yaml` 片段合并到现有网关配置；每个上游原生工具各绑定一个 `mcp_sources` 实例。
3. 为网关进程设置环境变量 `SEARCH1API_KEY`，值为 Search1API 控制台签发的 API Key。配置中只出现 `env:SEARCH1API_KEY` 占位，不包含实际凭据。
4. 重启或重载网关。上游远端要求 `Authorization: Bearer <API Key>`，因此片段使用 `Bearer env:SEARCH1API_KEY` 形式注入请求头。

也可改用上游 npm 包以 stdio 方式启动（`npx -y search1api-mcp@0.20.0`），但本片段采用官方远端 HTTP 地址。

## 凭据要求

Search1API 的全部 MCP 请求都需要凭据，包括工具发现；没有公开、无凭据即可读取的动态数据。远端支持 OAuth 或 API Key，本网关适配器使用 API Key 请求头。缺少、失效或被上游拒绝的凭据会返回 `OBJECT_AUTH_REQUIRED`；搜索入口会返回 `ok: false` 和错误说明。

## 未实测情况

- 当前环境没有 `SEARCH1API_KEY`，未对真实上游发起调用，也未验证账户配额、搜索结果或目标网页是否可抓取。
- `news`、`search`、`crawl` 的参数与返回结构依据材料中的 `src/types.ts`、README 和工具说明实现；上游未来版本可能改变字段。
- `article` 的抓取结果取决于上游 `crawl` 和目标站点是否允许抓取；失败时返回上游错误，不伪造正文。
- 示例地址只表示可解析的地址格式，不代表对应查询或网页已在当前环境实际读取成功。
