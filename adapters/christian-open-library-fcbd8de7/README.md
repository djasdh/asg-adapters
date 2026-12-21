# Christian Open Library 适配器

- 适配器 ID：`christian-open-library-fcbd8de7`
- 平台身份：Christian Open Library，上游 MCP 服务标识 `org.christianopenlibrary/library`
- 上游仓库：<https://github.com/Christian-open-library/Connector>
- 文档所标 revision：`f350f963681940af6c00fc8a19957d725c6c672e`
- 上游 MCP 地址：<https://mcp.christianopenlibrary.org/mcp>（Streamable HTTP）
- 入口：`index.mjs`
- 扩展清单：`asg-extension.json`
- 网关片段：`gateway.yaml`

## 提供的能力

上游 README 列出了九个只读工具：`search_library`、`read_passage`、`find_works`、`read_scripture`、`find_scripture_citations`、`define_term`、`check_quote`、`trace_phrase`、`find_quotations_of`。本材料没有给出这些工具的输入 Schema，因此适配器只接入了能够按公开说明确定的 `search_library`，没有猜测其余工具的参数，也没有调用任何写操作。

适配器提供：

1. 搜索能力：把用于检索的查询词发送到 `search_library`，返回若干条可解析的段落引用结果。
2. 对象 `passage`：一条资料库检索命中的原文记录。

`passage` 地址格式：

```text
christian-open-library-fcbd8de7@passage=<url编码的检索词>~<从1开始的名次>
```

实际示例：

```text
christian-open-library-fcbd8de7@passage=true%20holiness%20Ryle~1
christian-open-library-fcbd8de7@passage=Christianity%20has%20not%20been%20tried%20and%20found%20wanting~1
```

解析地址时，适配器会独立重新调用 `search_library`，取该检索词下的第 `名次` 条命中记录，因此不依赖之前调用搜索留下的会话状态。这里的“名次”是检索结果中的位置，并非上游永久不变的段落 ID；资料库排序变化后，同一地址可能指向不同的命中记录。`resolve` 返回 `query`、`position`、归一化为单行的 `text` 以及上游原始命中记录 `passage`。

搜索能力的 `recallLimit` 会被限制在 1 至 20，未提供时默认返回最多 8 条；这只是对本次上游返回结果的截取，没有实现上游翻页。

材料中没有价格、计费或交易工具，也没有相关数据，因此未提供 `price` 对象，也没有用空壳占位。

## 凭据与授权

上游 README 说明该服务需要登录后使用：可通过 Google、邮箱或 GitHub 登录，免费，MCP 端点受 OAuth 保护。没有公开的免凭据调用方式。

`gateway.yaml` 使用环境变量注入请求头：

```yaml
Authorization: "env:CHRISTIAN_OPEN_LIBRARY_TOKEN"
```

部署时应把环境变量 `CHRISTIAN_OPEN_LIBRARY_TOKEN` 设成完整的 `Authorization` 请求头值，通常为 `Bearer <access_token>`。令牌不应提交到仓库、写入 README 或放入 YAML。令牌过期或缺失时，上游通常返回 401、403 或认证提示；适配器会把这类错误映射为 `OBJECT_AUTH_REQUIRED`，搜索能力则返回 `ok: false` 和错误消息。

如果部署方使用的网关版本能够自行完成 MCP OAuth 发现与令牌刷新，应以网关实际支持的认证配置为准；本片段只覆盖“通过环境变量提供请求头”的方式，未验证网关是否会自行注入或刷新令牌。

## 部署

本适配器直接连接远端 HTTP MCP，不需要 `npx`、npm 包或本地进程。`gateway.yaml` 中每个上游工具绑定为一个独立 source：

- source 键：`christian_open_library_search_library`
- 上游工具：`search_library`
- 传输：`http`
- 地址：`https://mcp.christianopenlibrary.org/mcp`
- 超时：`30000 ms`
- 扩展的 `mcp_sources` 只包含上述 source

所有上游访问都经由 `ctx.mcp.call` 完成。适配器只声明和调用检索工具，不调用写工具，也不直接访问其他网络地址。

## 未实测与已知限制

- 编写时没有可用的 Christian Open Library 账号或访问令牌，因此没有向真实 MCP 端点发起调用，也没有完成端到端实测。
- 未取得 `search_library` 的真实 `inputSchema`；实现按照上游 README 的描述使用 `query` 作为检索参数，这一字段名和必填条件尚未在真实服务上验证。
- 响应解析会优先读取 `structuredContent`，否则尝试把文本内容解析为 JSON，并兼容 `results`、`passages`、`hits`、`items`、`matches`、`records` 等常见数组字段；如果真实响应结构不同，可能只能把整个响应作为一条文本命中，或需要调整 `extractHits`。这些返回字段名未在真实响应上验证。
- 上游 OAuth 获取、令牌有效期、刷新方式，以及 `env:CHRISTIAN_OPEN_LIBRARY_TOKEN` 在具体网关中的注入行为均未实测。
- 未实现分页、排序切换、精确短语模式、圣经译本选择或其他九个工具的能力；检索只使用上游首次返回的结果。
- 本适配器不保证检索排序长期稳定；`passage` 地址是按检索词和名次定位的便捷引用，不是上游稳定主键。
