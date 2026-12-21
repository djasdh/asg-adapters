# capit-net-30f4b650 — CAPIT.NET 只读适配器

本扩展包只暴露业务读取能力：城市搜索与城市对象、相册对象、聊天空间对象、SCAM 邮箱核查对象。所有上游访问均为只读，不涉及上游的创建、修改、删除、审批、付款或 AI 计费工具。

## 凭据与部署

上游是远端 Streamable HTTP MCP：`https://mcp-capit.capit.net/mcp`，官方说明使用 CAPIT.NET 账号的 OAuth 2.1 + PKCE（`auth.capit.net`）。本适配器不创建账号、不保存密码，也不实现 OAuth 登录流程。

部署时：

1. 在网关可访问的环境中设置 `CAPIT_NET_AUTHORIZATION`，其值应为可用的请求头值，例如 `Bearer <OAuth access token>`。该值是占位说明，仓库中不包含任何实际令牌。
2. 将该环境变量注入 `capit-net-30f4b650` 实例的六个私有 MCP 源；每个源都指向同一个远端地址，并只绑定一个上游原生工具。
3. 确保网关支持 `type: http` 的远端 MCP 传输及 `Authorization: env:CAPIT_NET_AUTHORIZATION` 的注入方式。

注意：上游说明 MCP 会话约一小时，OAuth 访问令牌由外部授权流程签发并可能短期有效。网关片段只接受静态环境变量占位符，不会自动完成 OAuth 授权或刷新；令牌过期后需要由部署方重新获取并更新环境变量。未配置有效令牌时，上游可能返回认证错误，适配器会尽量将其映射为 `OBJECT_AUTH_REQUIRED`。

## 清单对象与地址

对象地址均由 `capit-net-30f4b650@` 加业务地址组成，`resolve` 收到的是首个 `@` 之后的部分。

### 1. `city` — 城市

- 地址：`capit-net-30f4b650@city=<ville>|<ISO2>`，例如 `capit-net-30f4b650@city=Paris|FR`。
- 输入：城市名称；可选 ISO2 国家代码。名称和地址片段应做 URL 编码。
- 上游工具：`villes_rechercher`，参数为 `{ texte: <ville>, pays?: <ISO2> }`。
- 中间转换：从上游结果中取城市数组；按去重音、忽略大小写的名称做精确匹配，若地址含国家代码则同时要求国家代码一致。没有匹配抛 `OBJECT_NOT_FOUND`；多个匹配抛 `OBJECT_AMBIGUOUS`，不会擅自取第一项。
- 输出：`{ type: "city", data: <上游城市记录> }`。原始字段保持不变，适配器不重写城市数据。

### 2. `album` — 当前账号的相册

- 地址：`capit-net-30f4b650@album=<titre>`，例如 `capit-net-30f4b650@album=Vacances`。示例标题只表示地址格式，实际应替换为当前账号中存在的相册标题。
- 输入：相册标题。
- 上游工具及顺序：先 `albums_lister`（无参数）列出当前账号的相册；按标题精确匹配且仅允许唯一命中；再从命中记录取 `id`，调用 `album_lire({ id })`。
- 中间转换：标题匹配使用去重音、忽略大小写的规范化；找不到或同名多个分别抛 `OBJECT_NOT_FOUND`、`OBJECT_AMBIGUOUS`。相册内部照片属于该相册详情，不另建对象，也不预取其他资源。
- 输出：`{ type: "album", data: <album_lire 返回的数据> }`。

### 3. `chat` — 当前账号的聊天空间

- 地址：`capit-net-30f4b650@chat=<nom>`，例如 `capit-net-30f4b650@chat=Support`。示例名称只表示地址格式，实际应替换为当前账号中存在的空间名称。
- 输入：聊天空间名称。
- 上游工具及顺序：先 `chat_mes_chats`（无参数）列出当前账号的聊天空间；按名称精确匹配且仅允许唯一命中；再取 `id` 调用 `chat_lire({ id })`。
- 中间转换：同相册，精确匹配、唯一命中；不存在或重名时停止并报错，不取近似项或首项。
- 输出：`{ type: "chat", data: <chat_lire 返回的数据> }`。

### 4. `email` — SCAM 邮箱核查

- 地址：`capit-net-30f4b650@email=<adresse>`，例如 `capit-net-30f4b650@email=contact%40capit.net`。
- 输入：电子邮箱地址，即业务标识，不需要先取得内部 ID。
- 上游工具：`scam_courriel_verifier`，参数为 `{ courriel: <email> }`。
- 中间转换：只校验地址格式并解码，不缓存、不拼接其他对象。
- 输出：`{ type: "email", data: <上游核查结果> }`。返回“是否出现过、次数、时间范围”等上游原始内容，不对结果作推断。

## 搜索能力

- 搜索运行时：`engine.id = "gateway.search:capit-net"`，`engine.group = "gateway.search"`，`engine.name = "capit-net"`，与清单 `search_engines` 一致。
- 输入：查询词 `query`，作为 `villes_rechercher` 的 `texte` 参数；`options.recallLimit` 用于本地截断结果数量，默认 10、最多 50；`options.signal` 仅检查取消状态。
- 上游工具：`villes_rechercher`。
- 输出：每个候选为 `{ ref, text }`，`ref` 是可冷启动读取的 `capit-net-30f4b650@city=...`，`text` 为单行城市名称及地区/国家信息。无法构造可解析地址或没有名称的记录会被跳过。
- 失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`，不把工具错误文本当成城市对象。

## 明确未实现的内容

- `api`（API 密钥/订阅详情）：证据只说明存在密钥列表与订阅状态，没有给出可直接冷启动的密钥业务地址或详情读取方式，未实现。
- `image`（图片/照片）：没有独立于相册的冷启动定位方式；相册详情中的照片元数据保留在 `album` 数据内，未另建图片对象。
- 论坛、邮件、订单、SCAM 列表搜索、IP 检查、Jeanne、统计等其余只读工具：未纳入本包，以免把上游工具逐个照搬或扩展未证实的业务能力。

## 响应解析与未实测说明

节选只有工具说明，没有给出完整 JSON Schema。实现按说明中的语义使用参数名：`villes_rechercher` 的 `texte`/`pays`、`album_lire` 与 `chat_lire` 的 `id`、`scam_courriel_verifier` 的 `courriel`。列表结果优先读取文档直接提到的 `villes`、`albums`、`chats`，并兼容数组根、`results`/`resultats`/`items`/`data` 等常见包裹；记录字段也做了少量同义键兼容。

这些假设尚未在真实 CAPIT.NET 账号下实测，尤其是：

- 实际 MCP 输入 Schema 的字段名是否与上述名称完全一致；
- `structuredContent` 或文本 JSON 的实际包裹层与字段名；
- 当前账号是否已有示例中的相册名、聊天名；
- 上游对未认证、令牌过期、限流和对象不存在分别返回何种错误文本。

部署前应使用 `tools/list` 查看实际输入 Schema，并用真实账号验证每个工具的参数和响应；若上游 Schema 与假设不同，只需调整 `index.mjs` 中的参数名或列表/字段兼容键，并同步更新 `gateway.yaml` 中对应工具绑定。
