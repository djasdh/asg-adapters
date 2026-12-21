# YouTube 搜索结果适配器

## 身份与上游

- 适配器 ID：`youtube-search-results-scraper-keywo-41f31eba`
- 平台：Apify 托管的 Streamable HTTP MCP 服务
- 上游 Actor：`benthepythondev/youtube-search-results-scraper`
- 上游地址：`https://mcp.apify.com/?tools=benthepythondev/youtube-search-results-scraper`
- 业务能力：按关键词搜索 YouTube，返回标题、视频链接、频道、播放量、发布时间和时长等可见结果信息。

## 凭据要求

上游需要 Apify API Token，没有可用的免凭据读取路径。调用会在 Apify 账户中运行 Actor，并按该 Actor 的实际计费规则产生费用。

在 ASG 运行环境中设置环境变量 `APIFY_API_TOKEN`，其值应为：

```text
Bearer <Apify API Token>
```

`gateway.yaml` 只引用 `env:APIFY_API_TOKEN`，不包含实际凭据。没有该环境变量或 Token 无效时，读取会失败；适配器会把上游的认证类错误映射为 `OBJECT_AUTH_REQUIRED`。

## 对象与定位

对象类型为 `search-result`，表示某次关键词搜索中的一条视频结果。

地址格式：

```text
youtube-search-results-scraper-keywo-41f31eba@search-result=q=<URL 编码关键词>&rank=<名次>
```

示例：

```text
youtube-search-results-scraper-keywo-41f31eba@search-result=q=javascript%20tutorial&rank=1
```

- `q`：搜索关键词，需对特殊字符进行 URL 编码。
- `rank`：该关键词搜索结果中的正整数名次，范围为 `1` 到 `100`。
- `resolve` 会根据引用中的关键词重新执行搜索并取对应名次，不依赖之前的搜索、工具列表、会话或对话。
- 搜索结果是动态数据。排名和视频信息可能变化；如果该名次已不存在，会返回 `OBJECT_NOT_FOUND`。
- 未声明额外业务关联，因此 `links` 为空。

## 搜索入口

提供搜索能力，引擎 ID 为 `gateway.search:youtube-search-results-scraper-keywo-41f31eba`。搜索时最多请求 `100` 条结果，未指定召回数时默认请求 `10` 条；每条结果返回一个可独立解析的 `search-result` 引用和单行摘要文本。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入 ASG 扩展目录。
2. 将 `gateway.yaml` 中的 `search.sources` 和 `extensions` 片段合并到网关配置。
3. 在网关进程中设置 `APIFY_API_TOKEN`，重启或重载网关。
4. 通过搜索入口或示例引用验证读取。

## 未实测与核对项

本适配器未使用真实 Apify Token 进行联调，节选材料也未提供托管 MCP 的 `tools/list` 结果和 Actor 输入的完整 JSON Schema。当前实现按材料中的托管入口和关键词搜索能力，将工具名映射为 `youtube-search-results-scraper`，入参映射为 `searchQuery` 与 `maxResults`。部署前应以实际上游 `tools/list` 和 Actor 输入页核对工具名及入参；如不一致，需要同步调整 `gateway.yaml` 的 `tool` 字段和 `index.mjs` 中的搜索调用参数。
