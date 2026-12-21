# china-reachability-audit-d03d0774

本扩展把 China Reachability Audit 的 MCP 工具封装为两个可冷启动读取的业务对象：`reachability`（中国大陆住宅网络可达性测量）与 `x402_compliance`（x402 端点合规检查）。不提供搜索、候选列表、集合分页或导出能力；调用者凭已知对象地址直接读取。

## 业务输入

地址由网关去掉 `adapterId@` 后传入 `resolve`，格式为：

- `reachability=<URL 编码的绝对 http(s) URL>`  
  示例：`china-reachability-audit-d03d0774@reachability=https%3A%2F%2Fexample.com`
- `x402_compliance=<URL 编码的绝对 http(s) URL>`  
  示例：`china-reachability-audit-d03d0774@x402_compliance=https%3A%2F%2Fchina-reach-audit.2390098382-380.workers.dev%2Faudit-plus-v2`

`index.mjs` 会先对地址中的 URL 做百分号解码，再校验它必须是绝对 `http:` 或 `https:` URL 且不含空白字符。地址类型错误、编码错误或 URL 非法时抛出 `OBJECT_INVALID_REF`。不会读取调用者未指定的对象，也不会从匹配列表里擅自取首项。

## 业务输出

`resolve` 返回 `{ type, data }`，其中 `type` 严格等于地址中的类型，`data` 是对象形式的业务数据：

- 优先直接使用上游 MCP 返回的 `structuredContent`。
- 否则读取 `content` 中的文本并尝试解析为 JSON，包括被说明文字包裹的 JSON。
- 若无法解析为 JSON，则将原始文本放入 `{ "text": "..." }`。
- 若上游结果是数组，则放入 `{ "items": [...] }`。
- 不重新计算、补齐或伪造测量字段；不生成 `links`，因为上游没有提供可解析为 ASG 对象的关联地址。

### `reachability`

读取一个 URL 从中国大陆真实住宅网络测得的结果。按上游文档与示例，正常响应包含 HTTP 状态、解析到的 IP、`ms` 分段耗时（`dns`、`tcp`、`tls`、`ttfb`、`total`）、`region`、`measured_at` 等字段；上游也可能以 `results` 数组包装单条记录，`data` 会原样保留该包装。

若上游返回 `isError`、空结果，或返回的对象既不含 `text`、也不含 `results`/`items` 行、也不含 `http_code`、`ms`、`verdict`、`reachable`、`status` 等测量字段，则抛出 `OBJECT_READ_FAILED`。`ok:false` 但带有测量字段的结果仍会保留，例如目标不可达时的测量；只有 `ok:false` 且没有测量字段时才按读取失败处理。

### `x402_compliance`

读取对指定 URL 的无付款 x402 挑战检查结果。上游工具会请求目标并检查 HTTP 402 响应中的 scheme、network、amount、payTo、resource 等要素，返回具体问题列表。该对象只读检查，不发起付款，也不代表目标端点一定合规；非 x402 URL 通常会被报告为问题而不是成功合规。

由于仓库没有给出该工具的输出 Schema，`data` 原样保留上游返回的对象、解析后的 JSON 或 `{ "text": "..." }`；若上游返回数组则包装为 `{ "items": [...] }`。`isError`、空对象或空结果抛出 `OBJECT_READ_FAILED`。

## 上游工具与转换

| 对象类型 | 上游 MCP 工具 | 实际参数 | 本地转换 |
| --- | --- | --- | --- |
| `reachability` | `china_reachability` | `{ "urls": ["<解码并校验后的 URL>"] }` | 地址解码与 URL 校验；单 URL 放入 `urls` 数组；解析 `structuredContent` 或文本 JSON；校验测量结果形态 |
| `x402_compliance` | `x402_endpoint_check` | `{ "url": "<解码并校验后的 URL>" }` | 地址解码与 URL 校验；解析 `structuredContent` 或文本 JSON；保留上游检查结果 |

只使用 `ctx.mcp.call` 只读访问上游。两个工具分别绑定到独立私有 source，不把工具名直接暴露为业务能力。每次读取只调用一次上游，不预取关联内容，也不组合多个 URL 的测量。

## 部署

1. 保持 `asg-extension.json`、`index.mjs`、`gateway.yaml` 三个文件同级部署。
2. 清单 `entry` 为 `index.mjs`，无第三方依赖，需要支持 ESM 与全局 `URL` 的 Node.js 18 或更高版本。
3. `gateway.yaml` 通过流式 HTTP 连接远端 MCP 地址 `https://china-reach-audit.2390098382-380.workers.dev/mcp`，两个 source 的 `timeout_ms` 均为 120000，以覆盖一次可达性测量可能出现的较长超时。部署环境必须能出站访问该 HTTPS 地址。
4. `extensions` 的键严格使用清单 `adapterId`：`china-reachability-audit-d03d0774`；`mcp_sources` 只引用本文件中定义的两个私有 source。
5. 仓库同时提供了 npm 包 `china-reach-mcp@0.1.0`，但本扩展直接使用已公开的远端 MCP 端点，不启动本地 npm 进程。

## 凭据与付费边界

- 远端 MCP 端点本身未声明需要认证；`gateway.yaml` 未配置 `Authorization` 或其他密钥，也没有实际凭据。
- 扩展选择了单 URL 的 MCP 读取路径，不处理 x402 付款签名，也不调用付费的 3 URL/5 URL 批量接口。若上游对具体调用要求 x402 支付、登录或因配额拒绝请求，读取会失败并抛出 `OBJECT_READ_FAILED`，不会伪造结果。
- x402 合规检查工具只发起不付款的探测请求，不消耗 USDC，也不代表已购买任何报告。
- 上游文档对免费配额有不同描述（示例中出现 30 次/小时与 120 次/小时），实际限额、缓存与可用性以上游为准。

## 未实测情况与边界

- 本扩展文件生成时未对远端 MCP 做联网实测，响应形态依据仓库中的工具 Schema、`mcp-server/index.cjs`、`shop.cjs` 和文档示例实现；真实 MCP 输出若与文档不同，解析器会尽量兼容 `structuredContent`、JSON 文本和纯文本回退。
- `china_reachability` 的实际 MCP 输出是否总是平铺字段或使用 `results` 包装未在仓库中给出完整 Schema；代码同时接受两种形态，但不会猜测额外嵌套层级。
- `x402_endpoint_check` 的精确输出字段未在仓库中给出，因此只做对象级保留与非空校验，不伪造 `compliant`、`problems` 等字段。
- 可达性结果是单条中国大陆住宅宽带视角、带时间戳的抽样证据，会随 ISP、省份、路由和时间变化；它不等同于对所有中国大陆用户的可用性保证。
- 示例地址中，`https://example.com` 来自上游免费 `/audit` 文档示例；`https://china-reach-audit.2390098382-380.workers.dev/audit-plus-v2` 来自上游 x402 v2 文档，作为 `x402_endpoint_check` 的真实受保护端点示例。两者仍需在实际网络环境中验证可读性。
