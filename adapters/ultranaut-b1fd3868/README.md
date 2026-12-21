# UltraNaut 工作记忆适配器

## 上游与地址

- 适配器 ID：`ultranaut-b1fd3868`
- 上游注册项：`ai.ultranaut/ultranaut`，版本 `1.0.0`
- 上游仓库：`pragme-ai/ultranaut-mcp`，固定修订 `e5005652dd431f63b34b5a96d9a22079f11831af`
- 服务地址：`https://app.ultranaut.ai/api/mcp`
- 传输方式：Streamable HTTP
- 认证方式：OAuth 2.1 + PKCE（`S256`），支持 RFC 9728 受保护资源元数据、RFC 8414 授权服务器元数据、RFC 7591 动态客户端注册和 CIMD。上游不提供静态 API Key，也不使用按用户区分的密钥 URL。

## 提供的对象与检索

只绑定了上游的只读工具 `search` 和 `fetch`，不调用草稿、发送、保存、删除或其他写操作。

- `email`：邮件或邮件线程正文，可通过 `ultranaut-b1fd3868@email=<ID>` 冷启动读取。
- `file`：云盘文件或附件文档，可通过 `ultranaut-b1fd3868@file=<ID>` 冷启动读取。
- `image`：已建立视觉索引的照片或图片，可通过 `ultranaut-b1fd3868@image=<ID>` 冷启动读取。
- `pdf`：PDF 或扫描 PDF（含 OCR 页面），可通过 `ultranaut-b1fd3868@pdf=<ID>` 冷启动读取。

对象 ID 是上游返回的不透明标识，适配器只用 `encodeURIComponent` 把它放进地址；读取时原样传给 `fetch`。manifest 中的 `examples` 仅展示地址格式，不是上游真实记录 ID；有效引用应来自搜索结果。

搜索能力 `gateway.search:ultranaut-b1fd3868` 调用上游 `search`，把带有可识别类型和 ID 的结果转换为完整对象地址。行内没有可独立寻址 ID 的结果不会生成不可解析的引用。检索文本会压缩为单行并截断，避免被拆成多条候选。搜索失败返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

## 部署

将 `asg-extension.json`、`index.mjs` 放入扩展目录，并把 `gateway.yaml` 中 `search.sources` 和 `extensions.ultranaut-b1fd3868` 合并到现有网关配置。两个上游工具分别绑定为 `ultranaut_search` 和 `ultranaut_fetch`，均由适配器内部使用。

`gateway.yaml` 没有写入 `Authorization` 头，因为上游使用 OAuth 2.1，而不是静态凭据。部署环境必须具备以下任一能力：

1. 网关的远程 MCP 传输本身支持 OAuth 发现、动态客户端注册、浏览器授权和令牌刷新；
2. 在网关前部署能够完成 OAuth 2.1 流程并维护会话的 MCP 代理。

仅有静态请求头注入能力的环境无法直接完成该上游的登录流程。不要把真实令牌、Cookie 或客户端密钥写入仓库或 `gateway.yaml`；如代理需要环境变量，只能使用 `env:变量名` 占位。

## 凭据与数据条件

- 用户必须使用 UltraNaut 账号完成 OAuth 授权，并按上游要求连接需要查询的邮箱、云盘或其他数据源。
- 未授权时 `search` 和 `fetch` 都可能返回认证错误；解析对象时会抛出 `OBJECT_AUTH_REQUIRED`。
- 能读取哪些邮件、PDF、图片和文件取决于用户已连接的数据源、索引完成情况和账号套餐限制。
- 本适配器不声明存在无需登录即可读取的公开动态数据。

## 未实测与兼容性说明

本适配器未在真实 UltraNaut 账号上实测，因为当前环境没有完成 OAuth 授权，也没有可用的真实对象 ID。节选材料只给出了工具名称和用途，没有给出完整的 MCP `inputSchema` 与响应 Schema，因此实现中做了以下受控兼容：

- `search` 以 `{ query }` 调用，并按结果数组位于 `results`、`items`、`hits`、`matches` 或 `data` 进行解析；
- 结果类型根据 `type`、`kind`、`source_type`、MIME 类型、文件名或邮件特征推断；
- 对象 ID 从常见的 `id`、`item_id`、`document_id`、`file_id`、`email_id`、`thread_id`、`message_id` 等字段读取；
- `fetch` 以 `{ id }` 调用，优先读取 `structuredContent`，其次解析 JSON 文本，最后才把非空纯文本包装为 `{ text }`。

若上游真实 Schema 与上述字段不一致，需要按实际工具 Schema 调整请求参数映射和结果字段读取，但对象地址格式及只读边界无需改变。上游错误不会被当作对象数据返回；不存在、未认证和其他异常分别转换为 `OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED` 与 `OBJECT_UPSTREAM_ERROR`。
