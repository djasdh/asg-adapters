# UK Legal Research 适配器

## 身份与范围

- 适配器 ID：`uk-legal-research-7b6118f2`
- 上游仓库：`paulieb89/uk-legal-mcp`
- 上游服务：UK Legal Research，远端 MCP 地址 `https://uk-legal-mcp.fly.dev/mcp`
- 固定版本：`0.11.3`
- 本包只声明三个业务对象：`bill`（议会法案）、`citation`（OSCOLA 引用核验）、`law`（英国立法文档或具体条文）。
- 不把上游所有工具逐个暴露；只使用完成上述读取和搜索所需的只读工具。

## 业务输入

### 搜索

入口：`engine.runtime.search(query, options, ctx)`。

- `query`：必填，法案标题、关键词或立法名称，例如 `online safety bill`、`Housing Act 1988`。
- `options.recallLimit`：可选召回上限，默认 10，范围限制为 1 至 50。
- 搜索会同时查询英国议会法案和 legislation.gov.uk 立法，再返回候选引用。结果文本压成单行，避免一个候选被换行拆开。

### 对象地址

- 法案：`uk-legal-research-7b6118f2@bill=<bill_id>`
  - 示例：`uk-legal-research-7b6118f2@bill=3024`
  - `<bill_id>` 是上游返回的正整数法案 ID。
- 引用：`uk-legal-research-7b6118f2@citation=<URL 编码的引用文本>`
  - 示例：`uk-legal-research-7b6118f2@citation=%5B2024%5D%20UKSC%2012`
- 立法文档：`uk-legal-research-7b6118f2@law=<type>/<year>/<number>`
  - 示例：`uk-legal-research-7b6118f2@law=ukpga/1988/50`
  - 读取该立法的目录。
- 立法条文：`uk-legal-research-7b6118f2@law=<type>/<year>/<number>/section/<section>`
  - 示例：`uk-legal-research-7b6118f2@law=ukpga/1988/50/section/21`
  - 读取指定条文。`section` 使用业务条文号，例如 `21`、`12A`。

## 业务输出

### 搜索输出

成功时返回：

```json
{
  "ok": true,
  "latencyMs": 1,
  "results": [
    {
      "ref": "uk-legal-research-7b6118f2@bill=3024",
      "text": "法案标题 — 当前院别 · 当前阶段"
    }
  ]
}
```

失败时返回 `ok: false`，并带 `error.kind: "api"` 与 `error.message`。如果两个上游搜索都失败，才返回整体失败；其中一个成功时返回可用候选。

### 对象输出

`resolve` 返回 `{ type, data }`，其中 `data` 为上游成功响应的 `structuredContent` 或 JSON 文本内容。

- `bill`：返回法案详情，包括短标题、长标题、摘要、院别、当前阶段、是否成为 Act、御准日期、来源链接等。
- `citation`：返回该引用的解析字段、规范 URL（如可构造）、核验状态 `verified` 和置信度。
- `law`（文档地址）：返回该立法的目录数据。
- `law`（条文地址）：返回该条文的标题、正文、生效状态、适用范围、版本日期和截断信息。

对象读取失败时抛出错误。可识别的错误码：

- `OBJECT_INVALID_REF`：地址格式错误或地址中的字段不合法。
- `OBJECT_NOT_FOUND`：上游返回未找到类错误。
- `OBJECT_AUTH_REQUIRED`：上游返回认证或权限类错误。

本包不预取关联对象，也不预取后续页；搜索只返回候选引用。

## 上游工具与中间转换

| 本包调用源 | 上游原生工具 | 用途 | 中间转换 |
| --- | --- | --- | --- |
| `uklegal_bills_search` | `bills_search_bills` | 搜索法案 | 传入 `query`、`limit`，把上游 `bills[]` 映射为 `bill` 引用和单行文本，丢弃无有效 `id` 的行 |
| `uklegal_bills_get` | `bills_get_bill` | 读取法案 | 从 `bill=<id>` 解析整数 `bill_id`，直接调用并返回结果数据 |
| `uklegal_citations_resolve` | `citations_resolve` | 核验引用 | 对 `citation=` 后内容做 URL 解码，传入 `citation` 原文 |
| `uklegal_legislation_search` | `legislation_search` | 搜索立法 | 传入 `query`、`limit`，把上游 `results[]` 映射为 `law` 文档引用；过滤 `unknown`、非法年份和非法编号 |
| `uklegal_legislation_toc` | `legislation_get_toc` | 读取立法目录 | 从 `law=<type>/<year>/<number>` 解析类型、年份、编号，传入上游参数 |
| `uklegal_legislation_section` | `legislation_get_section` | 读取具体条文 | 从 `law=<type>/<year>/<number>/section/<section>` 解析四个业务字段；不把内部 URL 暴露给调用者 |

上游响应解析规则：优先读取 MCP 结果的 `structuredContent`；没有时拼接文本内容并解析 JSON；`isError` 一律视为错误，不把错误文本当作对象数据。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入扩展目录。
2. 将 `gateway.yaml` 的 `search.sources` 与 `extensions` 片段合并到网关配置。
3. 网关通过远端 Streamable HTTP 连接 `https://uk-legal-mcp.fly.dev/mcp`，六个绑定分别对应一个原生只读工具，`adapter_only` 为 `true`。
4. 每个绑定超时为 30 秒。搜索会并行调用法案搜索和立法搜索。

上游包也提供 PyPI 发布 `uk-legal-mcp@0.11.3`，可使用 `uvx` 启动；本包配置采用题目证据中声明的公开远端地址，不需要在网关侧安装 Python 包。

## 凭据要求

本包所选工具依据上游代码均为公开只读接口：

- 议会法案搜索与详情：无需凭据。
- OSCOLA 引用解析与 TNA/legislation.gov.uk 核验：无需凭据。
- legislation.gov.uk 搜索、目录、条文读取：无需凭据。

`gateway.yaml` 不含任何实际凭据。上游其他模块中需要 HMRC OAuth 等凭据的工具未纳入本包。

## 未实测情况

- 本包未在联网环境执行真实端到端调用；远端服务可用性、限流、TLS 与网关传输兼容性需部署后验证。
- 未验证 `bill=3024` 示例 ID 在部署时仍可读取，也未验证所有立法示例的实时正文；生产使用应以搜索返回的引用为准。
- legislation.gov.uk 对部分大型法案可能返回 AWS WAF 挑战或渲染等待；上游会报错，本包按上游错误返回，不会伪造条文内容。
- 搜索排序由上游决定；本包只做引用映射、过滤和单行文本压缩。
