# secondlayer-de1e7777

本扩展包封装 SecondLayer 托管的 Stacks 数据 MCP 服务，只暴露两个业务对象和一项业务搜索能力：合约 `contract`、事件页 `event`，以及按 SIP 特性检索合约的搜索。它不照搬上游工具清单，不提供部署、删除、子图写入、账户或计费等能力。

## 身份与上游

- 适配器 ID：`secondlayer-de1e7777`
- 平台与数据域：SecondLayer 托管的 Stacks 链数据服务，数据域为 `web`
- 上游 MCP 服务：`tools.secondlayer/secondlayer`，注册版本 `12.2.0`
- 上游地址：`https://api.secondlayer.tools/mcp`
- 使用的上游工具：`contracts_find`、`contracts_get_abi`、`index_events`
- 所有访问均为只读，通过 `ctx.mcp.call` 调用私有 `adapter_only` MCP 源完成。

## 业务能力

### 1. 搜索：按 SIP 特性找合约

- 入口：搜索运行时 `gateway.search:secondlayer-de1e7777`
- 输入：查询字符串，语义是上游 `contracts_find` 的 `trait`，例如 `sip-010`、`sip-009`、`sip-013`。这不是全文搜索。
- 输出：`{ ok, latencyMs, results }`。每个候选包含：
  - `ref`：`secondlayer-de1e7777@contract=<contractId>`
  - `text`：单行候选文本，包含合约 ID 与上游返回的该行摘要
- 上游工具及转换：调用 `contracts_find`，参数为 `{ trait, limit }`。`limit` 来自 `options.recallLimit`，缺省 20，最大 100。
- 列表解析：上游返回值可能是数组，或位于 `contracts`、`data`、`items`、`results` 下的数组（最多向下寻找两层）。每行从 `contractId`、`contract_id`、`id` 中取第一个符合 Stacks 合约 ID 格式的值。去重后生成候选，不会把近似项当作唯一目标。
- 失败：返回 `{ ok:false, latencyMs, error:{ kind:'api', message } }`。

### 2. 合约读取：`contract`

- 地址：`secondlayer-de1e7777@contract=<contractId>`
- 示例：`secondlayer-de1e7777@contract=SP2C2YFP12AJZB4MABJBAJ55XECVS7E4PMMZ89YZR.arkadiko-token`
- 输入：完整 Stacks 合约 ID，格式为 `<principal>.<contract-name>`，由地址本身携带，不依赖搜索或会话。
- 输出：`{ type:'contract', data }`，`data` 是上游 `contracts_get_abi` 返回的合约对象，包含注册表元数据和完整 ABI。
- 上游工具及转换：校验合约 ID 后调用 `contracts_get_abi`，参数为 `{ contractId }`，原样透传对象响应。
- 错误：ID 格式错误抛 `OBJECT_INVALID_REF`；上游 404 或 `not_found` 抛 `OBJECT_NOT_FOUND`；401/403 或 `unauthorized` 抛 `OBJECT_AUTH_REQUIRED`；其他失败抛对应的只读错误码。
- 不预取事件，也不附加未经证实的关联引用。

### 3. 事件读取：`event`

- 地址：`secondlayer-de1e7777@event=<eventType>[?contractId=<contractId>&fromHeight=<n>&toHeight=<n>&limit=<n>&order=<asc|desc>&cursor=<token>]`
- 示例：`secondlayer-de1e7777@event=stx_transfer`
- 输入：
  - `eventType`：必填，上游 `index_events` 的事件类型，例如 `stx_transfer`。
  - `contractId`：可选，按合约过滤。
  - `fromHeight`、`toHeight`：可选，非负整数区块高度。
  - `limit`：可选，1 到 200。
  - `order`：可选，`asc` 或 `desc`。
  - `cursor`：可选，上一页返回的不透明游标。
  - 未知查询参数会被拒绝，避免静默忽略。
- 输出：`{ type:'event', data, links? }`。`data` 是上游 `index_events` 返回的事件页信封，事件行在 `data.events` 中；若响应含非空 `next_cursor`，顶层 `links.next` 给出下一页事件引用。当前实现不生成 `prev` 链接，也不预取任何页。
- 上游工具及转换：把地址解析为 `index_events` 参数 `{ eventType, contractId?, fromHeight?, toHeight?, limit?, order?, cursor? }`，调用后校验存在 `events` 数组，再构造下一页地址。
- 错误：非法地址或参数抛 `OBJECT_INVALID_REF`；上游错误按与合约读取相同的规则映射为 `OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`、`OBJECT_RATE_LIMITED` 或 `OBJECT_UPSTREAM_ERROR`。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入扩展包根目录。
2. 将 `gateway.yaml` 中 `search.sources` 与 `extensions.secondlayer-de1e7777` 合并到网关配置；三个原生工具各自绑定一个私有 MCP 实例。
3. 设置环境变量 `SECONDLAYER_AUTHORIZATION`，值为完整的 HTTP Authorization 头内容，例如 `Bearer sk-sl_...`。`gateway.yaml` 只写 `env:SECONDLAYER_AUTHORIZATION`，不包含实际凭据。
4. 如网关不支持该环境变量或未注入请求头，托管端会拒绝受保护的工具调用。

## 凭据要求

- 本部署使用 SecondLayer 托管 MCP 地址。上游说明写明：托管端支持浏览器 OAuth 登录，客户端也可用 `Authorization: Bearer <sk-sl_ 账户密钥>`；托管端除免费证明工具外的工具调用需要登录或密钥。
- 上游 `contracts_find` 的工具描述称“Reads are public”，但托管 MCP 文档又要求工具调用带账户凭据。因此本包不宣称存在无凭据即可成功的已验证读取，也不在示例中伪造可用性。
- 事件读取、合约读取和搜索都通过同一托管地址，建议统一配置 `SECONDLAYER_AUTHORIZATION`。
- 本包不包含任何 API Key、OAuth Token 或会话 Cookie。

## 未实测与限制

- 未在具备 `sk-sl_` 密钥或 OAuth 令牌的环境中做端到端实测；示例地址和参数格式来自上游工具 Schema 与源码节选，不能视为已验证可在线读取。
- `contracts_find` 的返回结构在节选中未完整展示，当前实现按数组或 `contracts`/`data`/`items`/`results` 容器兼容解析，并从 `contractId`、`contract_id`、`id` 提取 ID。若真实响应使用其他信封或字段，需要按实际响应调整。
- `index_events` 的 `events` 数组形状来自仓库测试节选，下一页字段采用工具说明中的 `next_cursor`；未验证所有事件类型的枚举覆盖。
- `contracts_get_abi` 的响应对象原样返回，未根据实时 Schema 进一步裁剪或校验内部字段。
- 托管端若调整鉴权、限流或响应字段，本包只做错误映射，不自动重试或降级为写操作。
