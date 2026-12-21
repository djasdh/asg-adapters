# arXiv & OpenAlex 学术论文与网页提取适配器

## 上游

- 适配器 ID：`arxiv-openalex-academic-search-8e9ce330`
- 上游项目：`ralf9090/arxiv-academic-search-mcp`，版本 `1.0.0`
- 固定修订：`6d958683df770d0c1af37a50499aeb6a6186314e`
- 上游 MCP 地址：`https://agent-kiosk.vercel.app/mcp`（Streamable HTTP）
- 使用工具：`academic_search`、`web_extract`
- 上游说明中的升级页面：`https://agent-kiosk.vercel.app/buy`

本适配器只调用上述两个只读上游工具，不执行写操作。上游响应内容来自 arXiv、OpenAlex 和任意被提取网页，适配器不缓存内容。

## 对象与检索

### `paper`

用于定位单篇论文，支持三种标识：

- `arxiv:<arXiv ID>`，例如 `arxiv:1706.03762`
- `doi:<DOI>`，例如 `doi:10.1038/nature14539`
- `openalex:<OpenAlex Work ID>`，例如 `openalex:W...`

完整引用：

```text
arxiv-openalex-academic-search-8e9ce330@paper=arxiv:1706.03762
arxiv-openalex-academic-search-8e9ce330@paper=doi:10.1038/nature14539
```

由于上游没有单独的“按 ID 读取论文”工具，`resolve` 会以该标识作为查询调用 `academic_search`，再校验返回记录的 DOI、arXiv ID 或 OpenAlex ID 是否精确匹配。若上游未返回该论文或返回记录缺少匹配标识，会抛出 `OBJECT_NOT_FOUND`。该方式不依赖之前的搜索、会话或工具列表，可冷启动读取，但实际召回仍受上游检索排序和免费额度限制。

返回的论文数据包含规范化标识、标题、作者、年份、摘要、被引次数、期刊或会议、DOI、arXiv ID、OpenAlex ID、落地页和 PDF 链接。上游未提供的字段为 `null`。

### `document`

用于把公开 HTTP(S) 页面提取为干净 Markdown，并转交上游的提示注入扫描结果。

```text
arxiv-openalex-academic-search-8e9ce330@document=https%3A%2F%2Farxiv.org%2Fabs%2F1706.03762
```

整个 URL 建议使用 `encodeURIComponent` 编码；未编码且本身不含转义字符的 `http(s)://...` 地址也可直接使用。每次读取固定请求最多 12000 字符的 Markdown。目标页面若需要登录、禁止爬取、返回空正文或不是 HTML，可能失败并抛出 `OBJECT_INVALID_RESPONSE` 或上游错误。

### 搜索

提供 `gateway.search:arxiv-openalex-academic-search-8e9ce330` 搜索引擎，按主题、标题或论文标识检索论文。结果只把带有 DOI、arXiv ID 或 OpenAlex ID 的记录转换为 `paper` 引用，不会为缺少标识的记录生成不可解析引用。文本为单行标题、作者、年份、被引次数、标识和摘要节选。

`recallLimit` 会映射为上游 `limit`，默认 8，上限 15；上游未提供翻页参数，因此没有下一页链接。

## 部署

要求 ASG 0.6.2 或更高版本兼容的最小契约。将本目录作为扩展部署，入口为 `index.mjs`。将 `gateway.yaml` 片段合并到网关配置中，网关会为两个原生工具分别创建 `arxiv_openalex_academic_search` 和 `arxiv_openalex_web_extract` 两个仅适配器可见的 MCP 源，并通过 `ctx.mcp.call` 使用。

适配器不依赖本地 npm 包，也不需要 Node 侧额外依赖；只需网关能够通过 HTTPS 访问 `https://agent-kiosk.vercel.app/mcp`。两个源的超时分别为 30 秒和 45 秒。

## 凭据要求

- 免费层无需 API Key，上游说明为每天 2 次调用。直接使用仓库中的 `gateway.yaml` 即可无凭据读取，直到免费额度耗尽。
- 上游可选的付费密钥为 `ak_live_...` 订阅密钥，可在上游说明的购买页获取。仓库不包含任何实际密钥。
- 如需在网关层启用付费密钥，可在两个 `transport` 下增加请求头，例如：

  ```yaml
  headers:
    X-API-KEY: "env:AGENT_KIOSK_API_KEY"
  ```

  然后在 ASG 运行环境中设置 `AGENT_KIOSK_API_KEY`。这是可选配置，未设置时请保持仓库默认的无请求头配置。
- 免费额度耗尽、密钥无效、配额限制或支付要求会表现为上游工具错误；`resolve` 可能抛出带 `OBJECT_AUTH_REQUIRED` 的错误，搜索会返回 `{ ok: false, error: { kind: "api", message } }`。

## 未实测与限制

- 本适配器未在真实联网环境中对上述固定上游地址进行实测，抓取与展示字段基于任务所给 README 和工具 Schema。
- 上游文档确认了 `academic_search` 的 `query`、`limit`（1 至 15）和返回内容类别，但未给出完整 JSON 字段表。实现兼容 `structuredContent`、JSON 文本、代码围栏 JSON，以及常见的 `papers`、`results`、`items`、`works` 等数组包装和字段别名；若上游实际返回完全不同的结构，可能无法解析并报 `UPSTREAM_INVALID_RESPONSE`。
- 未登录的免费调用在真实上游上是否始终可用、每个 DOI 是否都能通过关键词查询精确召回，均未验证。
- `academic_search` 上游说明提到付费密钥可解除摘要遮罩；使用免费层时，部分摘要或数据集字段可能被截断或遮罩，适配器不会伪造这些内容。
- `web_extract` 受目标站点、超时、正文长度上限和上游提示注入检测行为影响，适配器不保证任意 URL 都能提取成功。
- 所有错误均保留上游或网关返回的可读原因；对象错误码包括 `OBJECT_INVALID_REF`、`OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`、`UPSTREAM_ERROR`、`UPSTREAM_INVALID_RESPONSE`。
