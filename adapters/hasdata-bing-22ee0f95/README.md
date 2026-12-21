# HasData Bing 适配器

## 上游
- 上游服务：HasData Bing MCP，仓库 `HasData/bing-mcp`，版本 `1.0.3`。
- 远端地址：`https://mcp.hasdata.com/mcp?apis=bing`，传输方式为 Streamable HTTP。
- 使用工具：`hasdata_bing_serp_getSearchResults`。根据给定材料，该工具只读，返回 Bing 自然搜索结果、广告区及 Copilot 答案等结构化数据。

## 地址与对象
- 对象类型：`search-result`，表示自然搜索结果中的单条结果。
- 地址格式：`hasdata-bing-22ee0f95@search-result=<query>:<index>`。
- `<query>` 必须经过 URL 编码，`<index>` 是从 1 开始的自然搜索结果序号。
- 示例：`hasdata-bing-22ee0f95@search-result=python%20web%20scraping:1`。
- 解析该地址时，会使用其中的查询词重新调用上游搜索，再按序号读取对应结果，不依赖之前的搜索会话。
- 搜索结果对象包含 `title`、`url`、`snippet`、`displayedUrl` 和 `position`。

## 搜索能力
- 提供搜索入口 `gateway.search:hasdata-bing-22ee0f95`。
- 搜索会直接调用上游工具，并把自然结果转换为可解析的 `search-result` 地址。
- 只向工具传递查询参数 `query`。给定材料没有提供市场、语言、设备、分页等可选参数的准确名称，因此未接入这些参数。

## 部署与凭据
- 上游要求 HasData API Key，并通过请求头 `x-api-key` 传递。
- 网关配置使用 `env:HASDATA_API_KEY` 占位，部署时由运行环境提供真实密钥。仓库中不包含任何实际凭据。
- 没有凭据时，搜索和对象解析都会失败，需要先取得有效 API Key。
- 适配器需要通过 `gateway.yaml` 中的 `hasdata_bing_22ee0f95_serp` 绑定上游工具，并由扩展配置引用该数据源。

## 未实测与限制
- 未使用真实 API Key 对远端服务进行实测，因此示例地址只表示格式，不保证在缺少有效凭据时能成功返回。
- 给定材料没有完整列出 `hasdata_bing_serp_getSearchResults` 的输入输出 Schema；实现根据材料中明确提到的查询语义和自然结果字段进行解析，并对常见的自然结果数组位置做了兼容处理。
- 答案、广告和模型等数据没有独立、可验证的标识方式，因此未声明为单独对象；当前只暴露可寻址的自然搜索结果。
- 分页参数未在材料中确认，因此搜索结果链接不会生成 `next` 或 `prev`，也不会生成无法解析的引用。
