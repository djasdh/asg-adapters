# velocour-a9ec7abb

Velocour 配送只读适配器。适配器身份为 `velocour-a9ec7abb`，平台为 Velocour MCP 服务。

注册表标签中的 `access-token`、`api`、`music-track` 与现有服务说明及只读工具不一致，未据此创建对象。可查证的业务对象是配送单：上游只暴露只读工具 `list_deliveries` 与 `get_delivery`，写工具 `create_delivery`、`cancel_delivery` 未接入。

## 业务输入与输出

### 1. 读取配送单 `delivery`

- 业务地址：`velocour-a9ec7abb@delivery=<id>`
- 示例：`velocour-a9ec7abb@delivery=1`
- 输入：配送单标识 `<id>`。
- 上游工具：`get_delivery`。
- 中间转换：解析并 URL 解码地址中的 `<id>`，调用 `ctx.mcp.call('get_delivery', { id })`。从 `structuredContent` 读取结果；没有时解析 `content` 中的文本 JSON。上游工具错误转为异常，并尽量标记 `OBJECT_AUTH_REQUIRED` 或 `OBJECT_NOT_FOUND`。
- 输出：`{ type: 'delivery', data }`，`data` 为上游配送单对象。

### 2. 读取配送单一页集合 `delivery-list`

- 业务地址：`velocour-a9ec7abb@delivery-list=all`
- 输入：无筛选参数。
- 上游工具：`list_deliveries`，调用参数为 `{}`。
- 中间转换：从 `structuredContent` 或文本 JSON 中取出配送单数组，优先识别 `deliveries`、`items`、`results`、`data`、`records`，再有限深度查找数组。每行用 `id`、`deliveryId`、`delivery_id` 或 `uuid` 生成 `delivery` 引用；行内容压缩为单行文本放在 `text`。
- 输出：`{ type: 'delivery-list', data: { items: [{ ref, text }] } }`。上游资料未给出可靠的分页游标格式，因此不生成 `links.next` 或 `links.prev`。
- 无独立地址的行不会作为其他对象暴露；集合中的行通过 `ref` 指向 `delivery`。

### 3. 搜索配送单

- 搜索入口：`gateway.search:velocour`，名称 `velocour`。
- 业务输入：查询字符串 `query`、`options.recallLimit`（默认 10，最大 50）、`options.signal`。
- 上游工具：`list_deliveries`，参数为 `{}`。
- 中间转换：读取当前列表页，将每行序列化为单行文本，按空白拆分查询词，不区分大小写，要求所有查询词均出现在行文本中；再按 `recallLimit` 截断。
- 输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`；失败时返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。
- 该搜索是对上游列表结果的本地筛选，不会向 Velocour 发送查询词，也不会翻页。中文查询不做分词，需以完整连续词匹配。

## 凭据与部署

1. 在 Velocour 的 **Integrations → API keys** 创建专用 API Key；仅需读取时优先使用权限最小、限定商户的 Key。
2. 将 Key 放入环境变量 `VELOCOUR_API_KEY`，不要写入仓库、README 或客户端共享配置。
3. `gateway.yaml` 通过远端 Streamable HTTP 地址 `https://velocour.com/mcp` 访问上游，并在请求头中使用 `Authorization: Bearer env:VELOCOUR_API_KEY`。需要网关支持 `env:NAME` 头变量替换。
4. 每个原生只读工具分别绑定为独立 MCP source，且全部设为 `adapter_only`；扩展键与 manifest 的 `adapterId` 完全一致。
5. 无需 npm 依赖或本地上游进程，入口为单文件 `index.mjs`，运行于支持 ESM 的 Node.js 22+。

## 未实测与限制

- 未使用真实 Velocour 凭据进行在线验证，也没有可用的实际配送单 ID；示例地址仅说明地址格式。无有效 `VELOCOUR_API_KEY` 时上游会要求认证，无法返回业务数据。
- 材料只包含工具名称和服务说明，未包含 `tools/list` 的完整输入输出 Schema。本实现按配送单标识调用 `get_delivery` 的 `{ id }` 参数，并对列表数组、行标识字段做兼容解析；若实际 Schema 的字段名或响应层级不同，需要按真实 Schema 调整。
- 未接入创建、取消配送等写工具；未实现 `access-token`、`api`、`music-track` 对象；未验证列表分页、过滤参数或服务端全文搜索。
