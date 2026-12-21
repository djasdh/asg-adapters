# 4Kcine 发行规格目录适配器

- 适配器 ID：`mcp-4kcine-catalog-9a177c2d`
- 上游目录：`com.4kcine/catalog`
- 上游名称：4Kcine Catalog
- 上游版本：`1.0.1`
- 上游仓库：`https://github.com/4kcine/4kcine-mcp`
- 上游 MCP 地址：`https://4kcine.com/mcp`（Streamable HTTP）
- 上游文档：`https://docs.4kcine.com/`
- 适配器版本：`0.1.0`

## 提供的能力

### 发行档案 `release`

地址格式：

```text
mcp-4kcine-catalog-9a177c2d@release=<movieId>
```

读取时调用上游 `get_title`，参数为 `{ movieId, pageSize: 20 }`，返回该片目的发行行数据。每行包含上游提供的画质、HDR、Dolby Vision、Atmos、音轨和字幕等规格，因此音频与字幕作为发行行内的字段返回。

上游没有提供仅凭音频或字幕自身标识进行独立读取的工具，所以本适配器不声明可独立寻址的 `audio`、`subtitle` 对象，避免生成无法解析的引用。

manifest 中的 `release=550`、`release=27205` 用于展示真实地址格式，采用公开常见的 TMDB 片目编号；本次未联网验证这两个编号在上游目录中的实际返回。

### 搜索 `4Kcine 片目与发行规格`

搜索入口为 `gateway.search:mcp-4kcine-catalog-9a177c2d`。它调用上游 `search_titles`，每次最多请求 10 个候选片目，并把带有效 `movieId` 的候选转换为 `release=<movieId>` 引用。搜索结果文本为单行，包含片名、年份、媒体类型和 `movieId`。

候选数组兼容上游响应中以下任一字段：`results`、`titles`、`items`、`candidates`；也兼容顶层直接返回数组。候选的片目编号读取 `movieId` 或 `movie_id`。搜索本身不依赖之前的搜索、工具列表、会话或对话。

## 凭据与配额

上游允许匿名执行 `initialize`、`tools/list` 和 `ping`，但 `catalog.read` 的实际读取调用需要认证。本适配器只实现只读能力，不调用任何写操作。

推荐使用 4Kcine 只读 API Key：

1. 在 `https://4kcine.com/ai` 生成具有 `catalog.read` 权限的 Key。
2. 将环境变量 `CINE_API_KEY` 设置为完整的 `Authorization` 请求头值，例如 `Bearer 4kc_...`，不要只填 Key 本身。
3. 网关通过 `Authorization: env:CINE_API_KEY` 注入该请求头。

上游也支持 OAuth 2.1（CIMD + PKCE），但本网关片段只配置 Bearer 环境变量方式，不实现交互式 OAuth 流程。

免费账户的只读调用额度为每个账户每天 20 次，另有站点级每日免费池、每分钟请求数和并发限制；具体限制以 4Kcine 当前说明为准。未提供有效 Key、Key 失效、额度耗尽或上游拒绝认证时，读取对象会失败；若上游错误文本包含认证相关提示，错误码为 `OBJECT_AUTH_REQUIRED`。

## 部署

1. 将 `asg-extension.json` 和 `index.mjs` 放入网关的扩展目录；目录名和 manifest 中的 `id` 使用同一个适配器 ID。
2. 将 `gateway.yaml` 中的 `search.sources` 和 `extensions` 合并进网关配置。片段绑定了两个上游原生工具：`search_titles` 和 `get_title`，各对应一个独立实例，并全部列入该扩展的 `mcp_sources`。
3. 在网关运行环境中设置 `CINE_API_KEY`。
4. 重载网关后，先用搜索获取片目引用，再解析对应的 `release` 对象。

配置中只出现环境变量占位符，不包含实际密钥。密钥应通过部署环境的秘密管理机制提供。

## 边界与未实测事项

- 本次没有可用的 4Kcine 凭据，也没有连接线上 MCP 端点，因此未实测 `search_titles`、`get_title` 的真实响应字段、认证失败文本、配额行为和网络延迟。
- 搜索候选的数组字段名来自上游文档的“候选”语义兼容处理，未通过线上 `tools/list` 或真实调用核对；若真实响应使用其他字段，搜索会返回缺少候选列表的错误，而不会伪造结果。
- `release` 读取固定请求第一页、每页最多 20 行。若某个片目的发行行超过一页，本适配器不会自动追加上游游标，只返回上游第一页内容。
- 只绑定搜索和读取片目发行行所需的上游工具；`compare_versions` 和 `get_collection` 未在本适配器中暴露，以免声明没有对应业务对象的入口。
