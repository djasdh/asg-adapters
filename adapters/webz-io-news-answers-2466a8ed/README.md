# Webz.io News Answers ASG 适配器

- **adapterId**：`webz-io-news-answers-2466a8ed`
- **上游服务**：`https://mcp.webz.io/news-answers/mcp`
- **范围**：只封装该端点文档中唯一可确认的上游工具 `answer_webz_news`，提供一个业务对象 `answer` 和一条搜索能力。没有把新闻搜索、博客、论坛、分段统计等其它 Webz.io 产品工具映射进来。

## 业务对象 `answer`

### 输入

调用者使用地址读取一个回答：

```text
webz-io-news-answers-2466a8ed@answer=<URL 编码的问题>
webz-io-news-answers-2466a8ed@answer=<URL 编码的问题>&detailed=true
```

- 问题必须非空、不超过 750 个字符、不超过 100 个以空白分隔的词，与上游工具的限制一致。
- `detailed` 是可选业务参数；省略或 `false` 请求简短回答，`true` 请求详细回答。
- 地址中的问题使用 `encodeURIComponent` 编码，因此问题内的空格、`&`、`=`、`?` 等字符不会破坏地址解析。
- 不需要调用者先取得任何内部 ID；问题本身就是可冷启动定位的业务键。

### 输出

返回：

```js
{
  type: 'answer',
  data: {
    query: '规范化后的问题',
    detailed: false,
    style: 'short' | 'detailed' | 'unknown',
    text: '上游返回的完整答案文本，含引用编号和链接',
    totalResults: 12 // 或 null
  }
}
```

- `text` 原样保留上游答案内容，不把引用拆成独立对象，也不猜测引用结构。引用编号、参考来源和链接由 Agent 在后续处理中解析或原样引用。
- `style` 从答案开头的 `Style: short` 或 `Style: detailed` 读取；若上游格式变化导致无法识别，则为 `unknown`。
- `totalResults` 优先读取结构化返回中的 `total_results` / `totalResults`，否则尝试从文本中匹配 `total_results`；没有可靠值时返回 `null`，不伪造数量。
- 没有独立可读的 `citation`、`news`、`article` 对象，因此不生成 `links`，也不生成不可解析的引用。

### 上游工具与中间转换

- 上游工具：`answer_webz_news`
- 参数：`{ query: 问题字符串, detailed: 布尔值 }`
- 网关中的私有绑定名：`webz_news_answers_answer`
- 转换过程：
  1. 解析地址并解码 `answer` 后面的问题；
  2. 校验问题长度、词数和空值；
  3. 调用 `ctx.mcp.call('webz_news_answers_answer', { query, detailed })`；
  4. 检查 MCP `isError`；
  5. 从 `content[].text` 和/或 `structuredContent` 中提取答案文本；
  6. 解析开头的 `Style:` 和可确认的 `total_results`；
  7. 返回 `type: 'answer'` 的对象数据。

### 错误

- 地址格式错误或问题编码无效：`OBJECT_INVALID_REF`
- 问题为空、超过 750 字符或超过 100 词：`INVALID_QUERY`
- 上游提示未授权、缺少令牌、需要登录或 OAuth：`OBJECT_AUTH_REQUIRED`
- 其它上游失败或无法提取答案：`UPSTREAM_ERROR`
- 请求已取消：`REQUEST_ABORTED`

## 搜索能力

- **搜索 ID**：`gateway.search:webz-news-answers`
- **名称**：`webz-news-answers`
- **输入**：`query`，即一个自然语言新闻问题；运行时会校验非空、长度和词数。
- **选项**：`options.recallLimit` 只用于决定是否返回候选；该上游一次只产生一条回答，因此最多返回一条。`options.signal` 用于取消检查。
- **上游调用**：搜索运行时也调用 `answer_webz_news`，固定 `detailed: false`，不伪造本地检索结果。
- **输出**：

```js
{
  ok: true,
  latencyMs: 1234,
  results: [
    {
      ref: 'webz-io-news-answers-2466a8ed@answer=...',
      text: '问题 — 单行答案摘要'
    }
  ]
}
```

- 返回的 `ref` 可直接交给对象读取；`text` 会合并换行并截断到约 1200 个字符。
- 上游调用、校验或授权失败时返回：

```js
{
  ok: false,
  latencyMs: 123,
  error: {
    kind: 'api',
    message: '失败原因'
  }
}
```

- 搜索本身会调用一次 `answer_webz_news`；随后读取同一个 `ref` 会再次调用上游。两次调用可能分别消耗账户额度，且生成式答案在两次调用间可能存在差异。本适配器不做缓存，也不在适配器内实现全局速率限制。
- 这里的“搜索”返回的是一条答案候选，不是新闻文章列表；文章列表能力需要 Webz.io 的其它产品端点，本任务证据中未对此适配器开放。

## 部署

1. 将本目录中的 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和 `README.md` 作为扩展包部署。
2. 在网关配置中合并 `search.sources.webz_news_answers_answer` 和 `extensions.webz-io-news-answers-2466a8ed`。
3. 运行环境设置 `WEBZ_API_TOKEN`，网关会用 `Authorization: env:WEBZ_API_TOKEN` 注入请求头。不要把令牌写入 `gateway.yaml`、`index.mjs` 或任何提交文件。
4. 入口为 `index.mjs`，无第三方依赖，无需 npm 安装。上游通过网关的 streamable HTTP MCP 绑定访问，超时设置为 45000 毫秒。

## 凭据要求

- 该上游端点需要 Webz.io 账号授权。通常使用 `Authorization: Bearer <Webz.io API token>`；支持 OAuth 的 MCP 客户端也可以交互式登录。
- 本 ASG 网关片段采用静态环境变量令牌方式，因此部署时应当提供 `WEBZ_API_TOKEN`。未提供有效令牌时，读取或搜索会失败；上游错误会被映射为 `OBJECT_AUTH_REQUIRED` 或搜索的 `ok: false`。
- 没有无凭据即可成功读取的真实示例；上述示例地址都需要有效 Webz.io 凭据和相应账户额度。README 和源文件中不包含实际凭据。

## 未实测情况与限制

- 本次实现依据仓库中的注册信息、端点元数据和 `webz-news-answers` 技能文档完成，没有使用真实 Webz.io 凭据进行在线实测。
- 证据中给出了上游工具名 `answer_webz_news`、参数 `query` / `detailed` 以及答案文本的大致格式，但没有给出完整的 MCP 输出 JSON Schema。实现兼容纯文本 `content`、JSON 文本和常见的 `structuredContent` 包装；若上游实际包装发生变化，需要调整 `parsePayload`。
- `style` 无法识别时返回 `unknown`，`totalResults` 无法确认时返回 `null`；不会从缺失字段推断答案或数量。
- 引用没有独立对象或独立读取工具，因此正文和引用都保存在 `answer.data.text` 中；`links` 为空。
- 技能文档建议上游调用间隔至少约 1 秒且不要并发调用；适配器不维护跨请求节流，调用方或网关应避免并发触发重复答案生成。
