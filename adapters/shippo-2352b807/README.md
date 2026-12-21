# Shippo 单源适配器（adapterId: `shippo-2352b807`）

## 业务能力

本适配器只暴露业务原子对象和地址候选搜索，不把 Shippo MCP 的全部工具逐个照搬到业务接口中。

- 读取地址：`shippo-2352b807@address=<object_id>`
- 读取包裹：`shippo-2352b807@package=<object_id>`
- 读取物流追踪：`shippo-2352b807@music-track=<carrier>/<tracking_number>`

`music-track` 是任务指定的类型名；根据上游工具目录，该对象实际读取 Shippo 的包裹追踪结果。未声明的 `music-track` 音乐数据能力不会被猜测或伪造。

## 业务输入

### 对象读取

- `address=<object_id>`：传入 Shippo 地址对象 ID，直接调用上游 `GetAddress`。
- `package=<object_id>`：传入 Shippo 包裹对象 ID，直接调用上游 `GetParcel`。
- `music-track=<carrier>/<tracking_number>`：传入小写承运商标识和追踪号，调用上游 `GetTrack`，参数转换为 `{ carrier, tracking_number }`。

地址解析器在 `index.mjs` 中完成引用格式校验和参数拆分；调用者不需要先调用列表工具获取内部 ID。`<object_id>`、承运商和追踪号均来自已有引用或调用者明确提供的业务标识。

### 搜索

搜索通过 `ctx.mcp.call` 调用上游 `ListAddresses`，请求当前页最多 100 条地址，在适配器内按 `name`、`company`、`street1`、`street2`、`city`、`state`、`zip`、`country` 和对象 ID 做不区分大小写的文本筛选，返回可继续 fetch 的 `address` 引用候选。搜索只读取地址列表当前页，不做跨页预取；更多结果可由调用方继续使用返回引用的地址对象或另行调用业务搜索。

## 业务输出

### resolve

返回 `{ type, data }`：

- `address`：上游 `GetAddress` 的对象响应。
- `package`：上游 `GetParcel` 的对象响应。
- `music-track`：上游 `GetTrack` 的对象响应。

上游失败时抛出带 `code` 的错误，可能包括 `OBJECT_INVALID_REF`、`OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`、`UPSTREAM_ERROR`。实现会校验上游返回必须是可解析且非空的业务对象，并把 MCP `isError`、文本内容和结构化内容统一解析。

### 搜索

返回单条搜索运行结果：

```js
{ ok: true, latencyMs: 1, results: [{ ref: 'shippo-2352b807@address=...', text: '地址文本 (对象ID)' }] }
```

失败时返回：

```js
{ ok: false, latencyMs: 1, error: { kind: 'api', message: '失败原因' } }
```

## 上游工具与转换

| 上游工具 | 用途 | 参数转换 | 响应处理 |
|---|---|---|---|
| `GetAddress` | 按对象 ID 读取地址 | `address=<id>` → `{ object_id: id }` | 解析 MCP 结构化内容或文本 JSON，要求为对象 |
| `GetParcel` | 按对象 ID 读取包裹 | `package=<id>` → `{ object_id: id }` | 同上 |
| `GetTrack` | 按承运商和追踪号读取追踪结果 | `music-track=<carrier>/<tracking>` → `{ carrier, tracking_number }` | 同上 |
| `ListAddresses` | 搜索地址候选 | 查询文本在适配器内筛选，不把查询文本伪造成上游参数 | 从响应中提取 `results` 或等价行数组，生成地址引用 |

实现不预取关联对象，不把工具列表、历史搜索或会话状态当作对象来源。

## 部署与凭据要求

- 运行网关需要 Node.js 18+ 与 `npx`，以通过 stdio 启动 `@shippo/shippo-mcp@3.0.4`。
- 上游为托管 Shippo MCP，默认需要每个用户的 Shippo OAuth 登录。该本地桥首次请求会打开浏览器完成 OAuth，并把会话缓存到本机用户目录；无头环境、CI 或远程 SSH 需要可用的浏览器回环登录条件，或等待/配置上游支持的 API Key 方案。
- `gateway.yaml` 中所有工具均声明为 `adapter_only`，并集中绑定到 `search.sources`；扩展键和清单 adapterId 均严格为 `shippo-2352b807`。
- 清单中的地址、包裹和追踪示例用于说明引用格式；其中追踪示例使用材料中出现的 USPS 追踪号格式。地址和包裹示例需要替换为当前授权账户中真实存在的对象 ID，否则会得到上游未找到或鉴权错误。
- 未在本环境实际连接 Shippo 账户，未验证真实 OAuth 登录、对象存在性和具体响应字段；也未验证上游当前是否接受 `ListAddresses` 的 `results` 参数。若真实接口参数或返回结构不同，应按上游最新工具 Schema 调整 `index.mjs` 中的参数名和响应解析。
