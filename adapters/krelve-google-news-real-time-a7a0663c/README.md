# krelve-google-news-real-time-a7a0663c

## 1. 适配器与平台

- 适配器 ID：`krelve-google-news-real-time-a7a0663c`
- 上游平台：Krelve 的 Google News Real-Time MCP，托管在 Apify 的 Streamable HTTP 端点。
- 适配器身份与平台身份分离：`krelve-google-news-real-time-a7a0663c` 是本扩展包身份，`Google News`、`Krelve`、`Apify` 是上游平台或数据来源。
- 本包只提供新闻搜索这一项业务原子能力，不把上游工具逐个暴露为业务对象。

## 2. 业务能力

当前仅声明搜索能力：

- 搜索入口：`gateway.search:krelve-google-news-real-time-a7a0663c`
- 业务行为：根据用户查询词调用上游 Google News 检索，返回单行候选列表。
- 不声明可读取对象：材料只证明上游具有 Google News 搜索能力，没有给出按 ID 读取单篇新闻、按主题读取固定 feed 或使用内部 ID 定位对象的工具及 Schema。因此本包不猜测对象读取接口，不返回不可解析的对象引用。

搜索结果中的 `ref` 使用上游返回的实际新闻链接，作为外部可打开的来源链接，而不是本适配器的对象地址。

## 3. 业务输入

搜索运行时接收：

- `query`：必填字符串，用户自然语言或关键词查询，例如 `NVIDIA AI`。
- `options.recallLimit`：可选正整数，用于限制返回候选数量；未提供时默认取前 10 条。
- `options.signal`：运行时由搜索框架传入的取消信号；当前 `ctx.mcp.call` 材料未提供该参数签名，因此未向下游转发。

本适配器不要求调用者提供内部新闻 ID、语言代码、国家代码或 Google News 主题内部标识。传入空查询会返回明确错误。

## 4. 业务输出

成功时返回：

```js
{
  ok: true,
  latencyMs: 123,
  results: [
    {
      ref: "https://news.google.com/...",
      text: "标题 | 来源 | 发布时间 | 摘要 | 链接"
    }
  ]
}
```

说明：

- `results` 中每个候选的 `text` 均为单行文本，避免被网关拆成多个候选。
- `text` 依次尝试包含标题、来源、发布时间、摘要和链接，缺失字段自动省略。
- `ref` 直接使用上游返回的新闻链接；没有合法 `http`/`https` 链接的条目会被丢弃，以免生成无法访问的引用。
- `recallLimit` 在本地对上游返回的候选做截断，不额外预取详情。
- 上游返回空集合时返回 `ok: true` 与空 `results`。

失败时返回：

```js
{
  ok: false,
  latencyMs: 123,
  error: {
    kind: "api",
    message: "具体失败原因"
  }
}
```

覆盖上游 MCP 返回 `isError`、调用抛错、响应为空、响应文本不是 JSON、查询词为空等情况。

## 5. 上游工具及中间转换

### 5.1 私有绑定

`gateway.yaml` 中只声明一个私有 `adapter_only` 数据源：

- 网关绑定键：`krelve_google_news_search`
- 上游工具名：`search_google_news`
- 传输方式：Streamable HTTP
- 上游地址：`https://krelve--google-news-realtime-mcp.apify.actor/mcp`

`index.mjs` 通过 `ctx.mcp.call('krelve_google_news_search', { query })` 调用该私有绑定；这里的第一个参数是 `gateway.yaml` 中的私有数据源键，而不是直接暴露给调用者的业务参数。

### 5.2 参数转换

- 业务输入只有一个关键词 `query`。
- 删除首尾空白后作为上游 `query` 字段传递。
- 不传任何需要调用者先查询再拼装的内部 ID。
- 不依赖之前的搜索、工具列表、会话或对话状态；每次搜索独立发起。

### 5.3 响应转换

1. 优先读取 `ctx.mcp.call` 返回的 `structuredContent`。
2. 没有 `structuredContent` 时，从 `content` 中查找 `type: "text"` 的文本并尝试 `JSON.parse`。
3. 从响应本身及其 `data`、`result`、`response` 中查找常见数组字段：`articles`、`results`、`items`、`news`、`headlines`、`entries`。
4. 对每个条目读取：
   - 标题：`title`、`headline`、`name`
   - 链接：`link`、`url`、`google_news_url`、`publisher_url`、`href`、`article_url`
   - 来源：`source`、`publisher`、`source_name`
   - 发布时间：`published`、`published_at`、`publishedAt`、`pubDate`、`date`、`publishedDate`
   - 摘要：`snippet`、`description`、`summary`、`content`
5. 将所有字段拼成单行文本并保留链接作为 `ref`。

适配器不预取任何链接、不调用额外工具、不把搜索结果转换成未声明的对象。

## 6. 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入网关对应的扩展目录。
2. 合并 `gateway.yaml` 到网关配置；扩展键必须保持为 `krelve-google-news-real-time-a7a0663c`，不能把连字符改成下划线。
3. 确保网关运行环境能够访问 `https://krelve--google-news-realtime-mcp.apify.actor/mcp`。
4. 在环境中提供 `APIFY_AUTH`。上游要求 `Authorization` 请求头使用 Bearer 形式，因此该环境变量的值应为完整的授权头值 `Bearer <APIFY_TOKEN>`，不要把令牌写入本包文件。
5. 重启或重载网关，使新增搜索源与扩展生效。

## 7. 凭据要求

- 上游端点明确要求 `Authorization` 请求头，且该值包含 Apify API Token。
- 本扩展没有硬编码任何真实凭据，只通过 `env:APIFY_AUTH` 引用环境变量。
- 需要在 Apify 控制台获取令牌，并按上游说明使用可用的 Apify 额度或套餐。
- 没有该凭据时，上游调用通常会返回鉴权错误；本适配器会把上游错误作为 `ok: false` 返回，而不会伪装成新闻数据。

## 8. 未实测情况与限制

以下内容未在本次编写中实测或无法由所给材料确认：

1. **上游工具名与参数 Schema 未在材料中给出完整清单**：当前按材料所描述的 Google News 搜索能力绑定为 `search_google_news`，并以 `{ query }` 调用。部署后需确认上游实际工具名与参数名；如实际不同，应只调整 `gateway.yaml` 的 `tool`、`index.mjs` 的调用参数，不应伪造响应。
2. **响应字段名未提供正式 Schema**：代码对常见字段名做了兼容读取，但实际返回结构仍需联调确认。
3. **未提供上游鉴权凭据**：未进行真实联网搜索测试，因此没有验证响应延迟、配额消耗、国家/语言默认值及返回数量上限。
4. **未实现对象读取能力**：材料未给出按新闻 ID 读取、解码单篇 Google News 跳转链接、读取主题 feed 或 PR velocity 的明确工具参数与返回 Schema，因此没有实现这些对象能力，也没有输出无法解析的内部 ID 引用。
5. **未实现时间窗口、国家、语言等过滤参数**：材料只说明了上游具备这些维度，但没有给出调用者可直接使用的参数 Schema；为避免猜测，当前只透传查询词。若后续补充 Schema，可在保持搜索原子能力不变的前提下扩展业务参数映射。
