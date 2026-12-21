# iranian-legal-corpus-f29e3724

## 能力范围

本适配器只暴露两个原子业务能力：

1. **搜索法律条文**：给定查询词，返回候选 `article` 引用及单行摘要。
2. **读取指定条文**：给定 `article` 引用，返回该条文对象。

上游材料提到 `law`、`note` 等语料类型，但节选中没有给出可验证的独立读取工具及其入参，因此没有声明 `law` 或 `note` 对象，也没有把判例、咨询意见、通函、计算器等工具逐个照搬为业务能力。

## 业务输入与输出

### 搜索

输入：

- `query`：非空字符串，必填。
- `options.recallLimit`：可选，默认 `5`，限制在 `1..20`。
- `options.signal`：运行时取消信号；当前实现不依赖它，取消后由上层终止。

输出成功时：

```json
{
  "ok": true,
  "latencyMs": 1,
  "results": [
    {
      "ref": "iranian-legal-corpus-f29e3724@article=<article_id>",
      "text": "标题 — 摘要 — https://hoghogh.ai/..."
    }
  ]
}
```

输出失败时：

```json
{
  "ok": false,
  "latencyMs": 1,
  "error": { "kind": "api", "message": "失败原因" }
}
```

每条候选的 `text` 被压成单行，避免被拆成多个候选。候选 `ref` 直接可用于冷启动读取，不依赖之前的搜索、会话或工具列表。

### 读取条文对象

地址格式：

```text
iranian-legal-corpus-f29e3724@article=<article_id>
```

网关会把适配器前缀去掉，`resolve` 收到 `article=<article_id>`。

成功返回：

```json
{
  "type": "article",
  "data": {}
}
```

失败时抛出带 `code` 的错误：

- `OBJECT_INVALID_REF`：地址格式或编码无效。
- `OBJECT_NOT_FOUND`：上游未找到对象。
- `OBJECT_AUTH_REQUIRED`：缺少或无效的授权凭据。
- `OBJECT_READ_FAILED`：上游返回格式异常或其他读取失败。

对象不预取关联内容，也不生成 `links`。

## 上游工具与中间转换

适配器通过 `ctx.mcp.call` 只读调用以下私有绑定：

| 私有 source 键 | 上游工具 | 用途 | 传给上游的参数 |
|---|---|---|---|
| `chistara_search_law_articles` | `search_law_articles` | 搜索法律条文 | `{ query, limit }` |
| `chistara_lookup_law_article` | `lookup_law_article` | 按标识读取单条条文 | `{ article_id }` |

中间转换：

- 搜索：把 `query` 去除首尾空白，把 `recallLimit` 规范为 `1..20` 的整数后作为 `limit` 传入。
- 搜索响应：优先读取 `structuredContent`；否则读取 `content[].text`，先尝试 `JSON.parse`，无法解析时按纯文本处理。
- 候选提取：兼容顶层数组，以及 `results`、`articles`、`items`、`hits` 或其 `data` 下的数组。
- 候选归一化：从 `article_id`、`articleId` 或 `id` 取标识；从 `title`、`name`、`article_title` 取标题；从 `snippet`、`excerpt`、`text`、`content` 取摘要；从 `source_url` 或 `url` 取来源链接。
- 引用构造与解析：构造时对标识做 `encodeURIComponent`，读取时做 `decodeURIComponent`，再传给 `lookup_law_article`。
- 读取响应：优先读取 `structuredContent`，否则解析文本 JSON；若返回 `{ article: {...} }` 则取内部对象，否则把整个对象作为条文数据。

## 部署与凭据

- 使用 `gateway.yaml` 中的两个 `http` MCP source，地址为 `https://hoghogh.ai/mcp`。
- 上游需要请求头 `Authorization: Bearer <personal token>`。`gateway.yaml` 只写占位符 `env:CHISTARA_AUTHORIZATION`；部署时把环境变量 `CHISTARA_AUTHORIZATION` 设置为完整的 `Bearer <personal token>`。个人令牌来自 hoghogh.ai 的「Settings → دستیار هوشمند」连接链接，不要写入代码或仓库。
- 上游工具列表是公开的，但每次工具调用都需要有余额的 Chistara 账户；成功调用会计费。
- 文档还提到 OAuth 端点 `https://hoghogh.ai/mcp/connect`，但本网关片段只配置静态 `Authorization` 头，不假设网关支持该 OAuth 流程。
- 两个 source 都设置 `timeout_ms: 30000`，且 `adapter_only: true`，不会作为公共工具直接暴露。
- 本包不包含任何实际凭据。

## 未实测与限制

- 交付环境没有 Chistara 个人令牌和付费余额，因此没有对真实上游执行搜索或读取调用。
- 节选只提供了上游工具名称和用途，没有提供工具输入 schema。`{ query, limit }` 与 `{ article_id }` 是按工具名称和最小必要参数对接的；部署前应通过上游 `tools/list` 核对真实字段名，若不同只需调整 `index.mjs` 中这两个调用参数。
- 示例地址 `article=1` 只用于展示可解析格式；没有真实搜索结果或账户，无法验证该 ID 是否对应实际条文。生产使用时应以 `search_law_articles` 返回的 `ref` 为准。
- 响应解析对字段名做了有限兼容；如果上游返回完全不同的结构，会按 `OBJECT_READ_FAILED` 或空搜索结果处理，不会伪造对象。
- 判例、咨询意见、通函、年率、量刑区间、程序期限和各类计算器均未纳入本版本。
