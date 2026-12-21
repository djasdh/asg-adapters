# Synorb 新闻与公司动态适配器

适配器 ID：`synorb-news-context-for-ai-agents-332679b0`

上游是托管在 `https://mcp.synorb.com/mcp` 的 Synorb MCP Server（Streamable HTTP）。本适配器只通过 `ctx.mcp.call` 只读调用上游，不新增上游工具，也不把上游工具逐个暴露为业务能力。

## 业务输入

### 1. 搜索：`gateway.search:synorb`

- 输入：自然语言查询 `query`，例如公司、机构、人物或主题；可选 `options.recallLimit` 控制返回候选数量。
- 行为：调用上游 `synorb-stream-search`，把结果中可识别的公司和播客流转换为候选。
- 输出：`results` 数组，每项包含：
  - `ref`：`synorb-news-context-for-ai-agents-332679b0@company=<流键>` 或 `...@podcast=<流键>`；
  - `text`：单行标题与摘要。
- 失败：返回 `{ok:false, latencyMs, error:{kind:'api', message}}`。
- 凭据：此能力对应上游发现工具，公开材料说明无需 Synorb Key。

### 2. 读取公司：`company=<流键>`

- 输入地址：`synorb-news-context-for-ai-agents-332679b0@company=nvidia`。
- 行为：用流键还原查询词，调用 `synorb-stream-search`，只接受流键或名称精确匹配且类型为公司的流；不取近似结果或第一项。
- 输出：`type: "company"`，`data` 为上游精确匹配的流记录，`links.news` 指向以该流名称作为命名来源的新闻页地址。
- 凭据：无需 Synorb Key。

### 3. 读取播客：`podcast=<流键>`

- 输入地址：`synorb-news-context-for-ai-agents-332679b0@podcast=acquired`。
- 行为：与公司读取相同，但类型必须归为播客/音频节目。
- 输出：`type: "podcast"`，`data` 为上游精确匹配的流记录，`links.news` 指向对应新闻页。
- 凭据：无需 Synorb Key。

### 4. 读取新闻页：`news=<来源名>[?form=<SEC表单>]`

- 输入地址示例：
  - `synorb-news-context-for-ai-agents-332679b0@news=Apple?form=8-K`
  - `synorb-news-context-for-ai-agents-332679b0@news=Federal%20Reserve`
- 业务参数：
  - 地址中的 `<来源名>`：上游所说的命名来源；
  - 可选 `form`：SEC 表单类型，例如 `8-K`。
- 行为：调用上游 `synorb-manifests`，传入命名来源和可选 SEC 表单过滤条件，返回上游给出的一页 Manifest 数据。
- 输出：`type: "news"`，`data` 为上游 Manifest 页对象；若上游直接返回数组，则包装为 `{items:[...]}`。
- 凭据：读取 Manifest 需要 Synorb Key。缺少或无效凭据时错误码为 `OBJECT_AUTH_REQUIRED`。
- 重要限制：公开材料只说明 `synorb-manifests` 可按来源、日期、发布方类型、SEC 表单读取 Manifest，没有给出单篇 Manifest 的寻址参数。因此本适配器不伪造文章 ID，`news` 表示“按来源和表单读取的一页新闻”，不是单篇文章对象；也没有自行编造 `links.next/prev`。后续页只以该工具实际返回的分页数据为准。

## 上游工具与中间转换

| 上游工具 | 用途 | 适配器中的转换 |
|---|---|---|
| `synorb-stream-search` | 发现覆盖公司、人物、发布方或主题的流 | 搜索时 `/` 原样传 `query`；`resolve` 时把 `company=<流键>` 或 `podcast=<流键>` 解码为查询词，再对流键/名称做精确匹配；从流的 `slug`、`id` 或名称生成可寻址流键；按类型字段区分 `company` 与 `podcast`。 |
| `synorb-manifests` | 读取有引用的 Manifest，可按日期、发布方类型、命名来源或 SEC 表单过滤 | 将 `news=<来源>` 映射为 `source`，将可选 `form` 映射为 `sec_form`；不伪造 Manifest ID。 |

未使用的上游工具：`synorb-catalog`、`synorb-details`、`synorb-configure-beacon`、`synorb-save-beacon`、`synorb-beacons`、`synorb-update-beacon`、`synorb-archive-beacon`、`synorb-profile`。本适配器不实现 Beacon 写入和账户管理，也不在读取公司或播客时预取详情或新闻。

## 响应解析与错误

- 优先读取 MCP 的 `structuredContent`；没有时解析 `content` 中的文本 JSON。
- 上游 `isError` 转为异常；401、403、认证、Synorb Key、Bearer 等文本转为 `OBJECT_AUTH_REQUIRED`。
- 地址格式错误：`OBJECT_INVALID_REF`。
- 精确匹配不存在：`OBJECT_NOT_FOUND`；精确匹配不唯一：`OBJECT_AMBIGUOUS`。
- 上游异常：`UPSTREAM_ERROR`；响应无法解析：`UPSTREAM_INVALID_RESPONSE`。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入 ASG 扩展目录。
2. 将 `gateway.yaml` 的片段合并到网关配置，确保 `search.sources` 中只有本适配器需要绑定的两个私有上游实例：`synorb_stream_search`、`synorb_manifests`。
3. 在网关环境中为需要读取 Manifest 的实例提供 `SYNORB_AUTHORIZATION`。该变量值必须是完整的请求头值 `Bearer <Synorb Key>`，不要把 Key 写进 YAML、源码或 README。
4. Synorb Key 由 `https://synorb.com/connect/start` 获取。公开材料说明发现工具无需 Key；`synorb-manifests` 需要 Key 或登录态。本适配器只支持请求头 Key，不实现 OAuth 登录流程。

## 未实测情况

- 提供材料中没有上游各工具的完整输入 Schema、输出 Schema 或样例响应，也没有实际 Synorb Key。本包未连接真实端点测试。
- `synorb-stream-search` 的 `query` 参数、`synorb-manifests` 的 `source` 与 `sec_form` 参数，以及流记录的 `slug`、`id`、类型字段和 Manifest 返回结构，均依据公开 README 的工具说明实现；若线上 Schema 使用不同字段名，需按真实 Schema 调整对应映射。
- 示例地址依据 README 中的业务场景（NVIDIA、Apple 8-K、商业播客）编写，不代表已在线上验证存在。实际使用前应以搜索返回的 `ref` 或精确匹配结果为准。
- 新闻页的分页、日期过滤、发布方类型过滤、单篇 Manifest 读取均未实现或未暴露，原因是没有可查证的地址参数与返回分页协议。
- 未实现任何写操作、账户工具或 Beacon 管理能力。
