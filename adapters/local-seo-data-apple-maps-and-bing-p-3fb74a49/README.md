# Local SEO Data：Apple Maps 与 Bing Places 适配器

## 上游与身份

- 适配器 ID：`local-seo-data-apple-maps-and-bing-p-3fb74a49`
- 上游 MCP：`io.github.localseodata/apple-bing`，版本 1.6.0
- 上游仓库：`localseodata/mcp-server`，修订 `59730821e4a025e27f98f0d15096908f94c22b1d`
- 上游地址：`https://mcp.localseodata.com/apple-bing/mcp`，传输方式为 Streamable HTTP
- 适配器只封装该聚焦服务；平台身份是 Apple Maps 与 Bing Places，适配器身份是上述 ID，两者不混用

## 提供的能力

- `map` 对象：按平台、关键词和地点读取本地排名，调用上游 `apple_maps` 或 `bing_local`。
- `listing` 对象：按平台、商家名称或关键词和地点读取商家资料，调用上游 `apple_business_profile` 或 `bing_business_profile`。评论或其他附带信息若存在，保留在商家资料响应中。
- 搜索入口：`gateway.search:local-seo-data-apple-maps-and-bing-p-3fb74a49`。查询格式为“关键词 in 地点”，同时读取两个平台的本地排名，返回各自可继续解析的 `map` 引用。单个平台失败时返回另一个平台的结果；两个平台都失败时返回错误。

未单独声明 `place` 和 `review`：提供的仓库节选中没有这四种对象的独立标识字段或独立评论工具，无法据此生成可靠、可冷启动解析的地址，因此没有猜测 ID 或伪造引用。

## 部署

把 `gateway.yaml` 合并到网关配置并加载本扩展。四个原生工具分别绑定为独立实例 `lsd_apple_maps`、`lsd_bing_local`、`lsd_apple_business_profile`、`lsd_bing_business_profile`，全部放在 `search.sources` 下并通过 `extensions.local-seo-data-apple-maps-and-bing-p-3fb74a49.mcp_sources` 关联。无需安装 npm 包，网关直接连接远端 HTTP MCP。

## 凭据要求

上游要求 API Key，注册表声明 `Authorization` 请求头必填。部署时设置环境变量：

```bash
LOCALSEODATA_AUTHORIZATION='Bearer sk_live_...'
```

变量值必须包含 `Bearer ` 前缀，并替换为在 Local SEO Data 控制台创建的密钥。仓库和本文件中不包含任何实际凭据。上游也支持 OAuth 或 URL 查询参数 `?key=`，但本适配器只按注册表声明使用 `Authorization` 请求头。未配置有效凭据时，上游错误会映射为 `OBJECT_AUTH_REQUIRED`，不会当作业务对象返回。

这些工具按上游说明会消耗账户额度，具体单价以 Local SEO Data 为准。

## 未实测事项与限制

- 当前没有可用 API Key，未对上游进行真实调用，也未验证实际响应结构。
- 任务提供的仓库节选只列出了工具名称和用途，没有包含 `apple_maps`、`bing_local`、`apple_business_profile`、`bing_business_profile` 的输入 Schema。本实现按工具用途假定排名工具接收 `{ keyword, location }`，商家资料工具接收 `{ query, location }`。若实际 Schema 的字段名不同，需要同步调整 `resolve` 与搜索实现中的参数名。
- 两个对象都直接返回上游的结构化内容；如果上游只返回非 JSON 文本，则包装为 `{ "text": "..." }`。仅作为对象返回，不会把上游工具错误当作数据。
- 排名对象要求同时提供 `keyword` 和 `location`；商家资料对象要求同时提供 `query` 和 `location`。搜索文本必须包含 ` in ` 分隔关键词与地点。
- 搜索结果中的文本是上游响应的单行压缩 JSON，单条最长截断为 1900 个字符；引用指向完整排名对象，重新解析即可获得上游完整响应。
- 未实现分页：上游结果数组原样返回；本适配器没有自行截断数组。
- 所有调用均为只读查询，没有调用任何写操作、审计任务或计费管理工具。
