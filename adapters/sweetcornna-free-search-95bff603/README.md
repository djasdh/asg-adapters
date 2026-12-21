# sweetcornna-free-search-95bff603

这是 `free-search-mcp` 的 ASG 单源适配器。适配器身份为 `sweetcornna-free-search-95bff603`，业务上只暴露两类能力：

- 一次网络搜索：返回可继续读取的网页文档候选。
- 一次文档读取：按 URL 读取指定公开网页。

不暴露上游的 `ask`，也不把 `exec` 的通用脚本能力逐个映射为业务对象。

## 业务输入

### 搜索

搜索入口为 `gateway.search:sweetcornna-free-search-95bff603`，输入：

| 输入 | 说明 |
| --- | --- |
| `query` | 搜索关键词，不能为空 |
| `options.recallLimit` | 候选数量，默认 10，限制在 1 到 50 |
| `options.signal` | 预留取消信号，当前适配器不向上游透传 |

### 文档读取

对象类型为 `document`，引用格式：

```text
sweetcornna-free-search-95bff603@document=<base64url(URL)>
```

读取时会对地址中的 `document=<token>` 做 base64url 解码，并要求解码结果是 `http://` 或 `https://` URL。无效格式返回 `OBJECT_INVALID_REF`。

manifest 中的示例：

```text
sweetcornna-free-search-95bff603@document=aHR0cHM6Ly9leGFtcGxlLmNvbS8
```

其含义是读取 `https://example.com/`；能否在当前网络成功抓取由上游和网络环境决定。

## 业务输出

### 搜索

成功时返回：

```json
{
  "ok": true,
  "latencyMs": 123,
  "results": [
    {
      "ref": "sweetcornna-free-search-95bff603@document=<base64url(URL)>",
      "text": "标题 — 摘要或上下文 — URL"
    }
  ]
}
```

`text` 为单行文本，避免一个候选被换行拆成多条。搜索结果只生成 `document` 引用，不预取页面。

失败时返回：

```json
{
  "ok": false,
  "latencyMs": 123,
  "error": {
    "kind": "api",
    "message": "失败原因"
  }
}
```

### 文档读取

成功时返回：

```js
{
  type: 'document',
  data: {
    url: 'https://example.com/',
    title: 'Example Domain',
    content: '...',
    content_truncated: false,
    // 以及上游 PageResult 中其他可序列化字段
  }
}
```

`content` 最多保留 12000 个字符，超过时 `content_truncated` 为 `true`。`url` 缺失时会用请求 URL 补齐。上游返回格式不是对象或 JSON 解析失败时抛错，不返回空壳文档。

读取失败时按错误文本映射：

- 含 401、403、授权、登录等：`OBJECT_AUTH_REQUIRED`
- 含 404、not found 等：`OBJECT_NOT_FOUND`
- 其他：`OBJECT_FETCH_FAILED`
- 地址格式错误：`OBJECT_INVALID_REF`

## 上游工具与中间转换

### `search`

来源绑定为 `free_search_search`，对应上游 MCP 工具 `search`。适配器传递：

```json
{
  "query": "用户查询",
  "limit": 10
}
```

上游该工具在证据中返回 Markdown 文本。适配器解析 Markdown 链接 `[标题](URL)`，若某行没有 Markdown 链接则回退为提取裸 `http(s)` URL；随后按 URL 去重、限制数量，并把下一行作为摘要候选，生成单行 `text` 和 `document` 引用。

该解析依赖上游当前 Markdown 排版。如果上游改变输出格式，可能少返回候选，但不会把解析失败伪装成文档对象。

### `exec`

来源绑定为 `free_search_exec`，对应上游 MCP 工具 `exec`。上游没有独立的单页抓取 MCP 工具，但文档明确提供 `exec` 内的只读 Host API `web.fetch(url)`。

适配器只执行以下固定读取脚本：

```js
async () => {
  const url = "...请求的 URL...";
  const page = await web.fetch(url);
  const output = Object.assign({}, page);
  if (typeof output.content === 'string') {
    output.content_truncated = output.content.length > 12000;
    output.content = output.content.slice(0, 12000);
  }
  return JSON.stringify(output);
}
```

随后从 `exec` 的文本结果中解析 JSON。使用 `JSON.stringify` 是为了避免 `exec` 把页面对象渲染成 Markdown，从而保留字段名和正文边界。调用时设置 `max_tokens: 20000`、`timeout_s: 30`。

`exec` 在上游是通用沙箱工具，但本适配器只调用 `web.fetch`，不调用文件、网络下载或其他写入类 Host API。

## 部署

需要：

- ASG 0.6.2 兼容网关。
- `gateway.yaml` 所在网关能够执行 `uvx`。
- 可访问 `free-search-mcp==1.0.1` 包及其运行所需外部网站。
- 将四个文件按本包结构部署，`entry` 为 `index.mjs`。

启动方式固定为：

```text
uvx free-search-mcp==1.0.1
```

`gateway.yaml` 为 `search` 和 `exec` 分别绑定一个私有的 `adapter_only` MCP 实例；两个实例都通过 stdio 启动。`extensions` 键严格使用 manifest 的 `adapterId`。

## 凭据要求

默认使用 `free-search-mcp` 的公开、无 API Key 能力：

- 不需要 API Key。
- 不需要注册账号。
- 不要求配置 `SEARCH_MCP_HTTP_TOKEN`；该变量只用于上游的 HTTP 服务模式，本适配器使用 stdio。
- 不要求配置可选的搜索代理、答案生成后端或登录型引擎；本适配器只使用 `search` 和 `exec` 中的 `web.fetch`。

上游可能通过环境变量提供可选代理或可选引擎凭据，但这些不是本适配器工作的必要条件，本文件不包含任何实际凭据。

## 未实测情况与已知限制

- 本实现基于给定仓库文档、工具 Schema 和代码节选编写，未在真实网关中做端到端实测。
- `search` 的 Markdown 解析基于证据中“搜索工具返回渲染文本”的实现推断；真实输出可能随版本调整。已提供裸 URL 回退，但不能保证所有排版变化都能恢复摘要。
- 文档读取依赖 `exec` 内 `web.fetch` 返回可序列化的页面对象；未记录到真实 `PageResult` JSON 样本，字段名以实际返回为准。
- `exec` 输出有 token 上限，适配器已把正文截到 12000 字符并设置较大输出预算；极长元数据或异常响应仍可能触发上游溢出或失败。
- `document` 读取只通过 URL 冷启动，不依赖搜索结果或会话。搜索候选与文档对象之间不缓存、不预取。
- 搜索可能因上游引擎限流、验证码、地域限制或网络问题返回空列表或错误；搜索运行时会返回 `{ok:false,...}`，文档读取会抛错。
- 示例 URL `https://example.com/` 的抓取成功与否取决于部署网络和上游 SSRF/抓取策略，未进行联网验证。
