# LawDiver 单源适配器

适配器 ID：`lawdiver-f7d256c5`。本适配器只读地接入 LawDiver 的远端 MCP，提供法律引证核查、判例读取、成文法/法规读取和判例关键词检索。

## 上游

- 服务：LawDiver（`com.lawdiver/lawdiver`，版本 `1.0.2`）
- 远端 MCP：`https://lawdiver.com/mcp`，传输类型为 `streamable-http`
- 仓库：`https://github.com/lawdiver/lawdiver-claude-plugin`
- 固定修订：`b4ac9cf9e181c131ba713ea46afe4b4077a21288`
- 产品与连接说明：`https://lawdiver.com/connectors`
- 工具目录：`https://lawdiver.com/mcp/toolspec.json`

本适配器使用以下只读工具：`check_citation`、`retrieve_case`、`retrieve_statute`、`search_cases`。未调用任何写入工具，也未暴露仅用于界面展示的 `view_case` 或 `view_authority`。

## 对象与地址

| 类型 | 上游工具 | 地址格式 | 示例 |
|---|---|---|---|
| `citation` | `check_citation` | `lawdiver-f7d256c5@citation=<引证>` | `lawdiver-f7d256c5@citation=576%20U.S.%20644` |
| `law` | `retrieve_case` | `lawdiver-f7d256c5@law=<引证>` | `lawdiver-f7d256c5@law=576%20U.S.%20644` |
| `regulation` | `retrieve_statute` | `lawdiver-f7d256c5@regulation=<引证>` | `lawdiver-f7d256c5@regulation=42%20U.S.C.%20%C2%A7%201983` |

地址中的引证使用 URL 编码，也兼容直接写入空格等字符。解析时会对 `=` 后的值做 URL 解码并去除首尾空白；不支持额外的前缀、分片或查询参数。三种对象都只凭地址即可冷启动读取，不依赖此前检索或工具列表。

`citation` 返回引证核查结果；`law` 通过 `retrieve_case` 返回判例数据；`regulation` 通过 `retrieve_statute` 返回成文法或法规数据。上游返回的 JSON 对象会原样放入 `data`；若上游返回字符串，则包装为 `{ "text": "..." }`；若返回数组，则包装为 `{ "items": [...] }`。

## 搜索

搜索入口为 `gateway.search:lawdiver-f7d256c5`，显示名“LawDiver 判例检索”，调用 `search_cases`。查询参数为 `query`，返回结果数量受 `options.recallLimit` 限制（默认 10）。每条结果会转换为 `law` 引用，地址由结果中的引证字段生成；没有可用引证字段的条目会被省略，因为无法构造可解析的引用。返回文本会合并标题、引证、法院、年份、摘要等存在的字段，并压成单行。

搜索结果示例中的 `576 U.S. 644`（Chevron）和 `42 U.S.C. § 1983` 是公开法律引证，用于说明地址格式，不代表免登录即可读取。

## 部署与凭据

`gateway.yaml` 将四个原生工具分别绑定为四个 MCP 源，并全部通过扩展 `lawdiver_f7d256c5` 暴露给适配器。源使用远端 HTTP 传输，地址固定为 `https://lawdiver.com/mcp`，超时 30 秒。

LawDiver 要求授权。上游文档优先推荐 OAuth，同时支持 API key 的 `Authorization: Bearer ...` 请求头。本片段采用请求头方式，密钥只能通过环境变量 `LAWDIVER_API_KEY` 注入，配置中不得写入真实密钥：

```yaml
headers:
  Authorization: "env:LAWDIVER_API_KEY"
```

部署前在网关运行环境中设置 `LAWDIVER_API_KEY`。密钥需在 `https://lawdiver.com` 注册后获取，具体步骤见 `https://lawdiver.com/connectors`。当前材料没有提供无凭据即可成功读取的公开示例，因此所有对象的实际读取都要求有效凭据。若网关改用 OAuth，需要同步调整 `transport.headers` 或认证配置，本片段本身不实现 OAuth 流程。

## 未实测情况与限制

- 编写本适配器时没有对 `https://lawdiver.com/mcp` 发起联网调用，所有示例均未在真实凭据下端到端验证。
- 上游材料只给出了工具名称、用途概述和部分文档，没有附上完整的工具入参 JSON Schema。实现按工具名和文档语义使用 `check_citation({ citation })`、`retrieve_case({ citation })`、`retrieve_statute({ citation })`、`search_cases({ query })`；若上游实际 schema 使用其他参数名或需要额外必填字段，需要按 `https://lawdiver.com/mcp/toolspec.json` 调整。
- 返回结构兼容 `structuredContent` 与文本 JSON；纯文本结果会包装为 `{ text }`。搜索按 `results`、`cases`、`items`、`data` 数组提取条目，并读取 `citation`、`cite`、`reporter_citation`、`citation_string`、`bluebook_citation` 等可能的引证字段；实际字段不同时可能得不到结果，应据真实响应修正。
- 错误处理会把含未授权、认证、OAuth、401、403 等字样的上游错误映射为 `OBJECT_AUTH_REQUIRED`，把含未找到、404 等字样的错误映射为 `OBJECT_NOT_FOUND`，其余作为普通上游错误抛出。该识别基于文本，不是上游错误码。
- 搜索失败统一返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。空查询会直接失败，不调用上游。
