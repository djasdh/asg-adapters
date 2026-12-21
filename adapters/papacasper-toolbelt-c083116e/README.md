# PapaCasper MCP Toolbelt 只读适配器

## 1. 身份与范围

- 适配器包身份：`papacasper-toolbelt-c083116e`，与 `asg-extension.json` 的 `id`、`gateway.yaml` 中 `extensions` 的键一致。
- 上游平台：PapaCasper MCP Toolbelt，MCP 端点 `https://papacasper.com/mcp`。
- 依据版本：仓库 `papacasper/mcp-toolbelt`，revision `f09e4a6c6ec00c3d92d89789927a74ddf7911dcf` 的源码与工具 Schema。
- 对外能力：仅四个只读业务对象 `page`、`domain`、`email`、`certificate`，没有把上游几十个工具逐个映射为对象。
- 不提供搜索：上游没有按关键词返回站点、域名或邮箱候选的索引型工具，因此 manifest 的 `provides` 为空，未声明 `search_engines`，也未导出搜索 runtime。

## 2. 凭据、计费与可读性

上游源码显示：

- `tools/list` 免费，但本适配器不把它作为业务对象暴露。
- `tools/call` 需要有效凭据：卡付订阅生成的 API Key（`mcptb_...`），或通过 x402 按次付款。
- 网关配置使用静态请求头 `x-api-key: env:PAPACASPER_API_KEY`。环境变量值应是原始 API Key（以 `mcptb_` 开头），不要加 `Bearer ` 前缀。
- 当前 `gateway.yaml` 没有实现 x402 动态签名；未配置或配置了无效/额度不足的 API Key 时，上游会返回 401/402/付款或额度错误，适配器统一抛出 `OBJECT_AUTH_REQUIRED`。
- **没有无凭据即可成功的对象读取示例。** 四个示例地址都是真实可解析的格式，但成功读取均需要有效的付费 API Key。

## 3. 地址与业务对象

统一地址形式为 `papacasper-toolbelt-c083116e@<type>=<value>`，网关按首个 `@` 分发后，`resolve` 收到的是 `<type>=<value>`。`value` 必须是百分号编码后的文本；`resolve` 先解码，再校验并转换。

| 对象 type | 业务含义 | 地址示例 | 上游工具 |
| --- | --- | --- | --- |
| `page` | 公开网页可读内容快照 | `papacasper-toolbelt-c083116e@page=https%3A%2F%2Fexample.com%2F` | `url_to_markdown` |
| `domain` | 域名注册与 DNS 健康信息 | `papacasper-toolbelt-c083116e@domain=example.com` | `domain_health_check` |
| `email` | 单个邮箱地址的公开可验证信号 | `papacasper-toolbelt-c083116e@email=user%40example.com` | `email_address_validate` |
| `certificate` | 主机 443 端口 TLS 证书摘要 | `papacasper-toolbelt-c083116e@certificate=example.com` | `ssl_cert_check` |

所有对象都是单次读取，直接返回指定对象，没有集合分页，也没有跨对象预取或 `links`。

## 4. 对象逐项说明

### 4.1 `page`

- 业务输入：一个已知的公开网页 URL，经 URL 编码后放在 `page=` 后。解码后必须是绝对 `http` 或 `https` URL，长度不超过 2048；拒绝带用户名/密码的 URL；fragment 会被移除，query 保留。
- 中间转换：`decodeURIComponent` 解码，`new URL` 解析规范化并去掉 hash，再作为 `url` 传给上游。
- 上游工具及参数：`url_to_markdown({ url })`。
- 业务输出：`{ sourceUrl, title, content }`。`sourceUrl` 为上游回显的请求 URL（不是承诺的重定向最终地址）；`title` 是 `<title>` 文本，可能为空字符串；`content` 是去脚本样式后的文本，上游对超过约 20000 字符的内容截断并追加 `[truncated]`。
- 失败与边界：上游抓取返回 404 等错误会映射为 `OBJECT_NOT_FOUND`；私网/回环目标由上游 SSRF 防护拒绝，表现为上游错误；返回结构不符合 Schema 时抛出 `OBJECT_UPSTREAM_ERROR`。

### 4.2 `domain`

- 业务输入：裸域名（不含协议、路径、端口或用户信息），可带 Unicode，可带结尾点。解码后转小写、去结尾点、IDN 转 ASCII，要求至少两段且每段符合主机名标签格式。
- 中间转换：规范化为主机名后，作为 `domain` 传给上游；不拆分或组合其他对象。
- 上游工具及参数：`domain_health_check({ domain })`。
- 业务输出：`{ domain, whois, dns }`。
  - `whois`：正常时含 `registrar`、`createdDate`、`expiryDate`、`daysRemaining`、`expired`、`whoisServer`，字段可为 `null`；WHOIS 子步骤失败时上游返回 `{ error }`，仍属于成功对象。
  - `dns`：`nameservers`、`a`、`aaaa`、`mx`（如 `10 mail.example.com`）、`spf`、`dmarc`、`dkimSelectorChecked`（上游固定检查 `default`）、`dkim`、`issues`。
- 失败与边界：WHOIS 失败不会让整个调用失败，而是体现在 `whois.error`；DNS 读取失败通常体现为空数组、`null` 或 `issues`。上游工具错误、网络错误、401/402 或返回结构不符才抛错。

### 4.3 `email`

- 业务输入：URL 编码后的单个邮箱地址字符串。解码并去除首尾空白后，要求非空、长度不超过 254、不含 CR/LF/NUL。适配器不预先拒绝语法不完整的邮箱，因为“语法是否有效”本身是该对象的结果。
- 中间转换：只做上述规范化，然后原样作为 `email` 传给上游。
- 上游工具及参数：`email_address_validate({ email })`。
- 业务输出：
  - 公共字段：`email`、`syntaxValid`、`hasMx`、`isDisposable`、`isRoleAccount`、`issues`。语法无效时后三项可为 `null`。
  - 语法有效时另有：`domain`、`mxHosts`、`deliverabilityRisk`（`high` / `medium` / `low`）。
- 失败与边界：语法无效仍是正常对象（`syntaxValid: false`），不是适配器错误。该工具只读 DNS 与内置规则，不发送邮件，也不检查真实邮箱是否存在；一次性邮箱域名表不是穷举。只有上游调用失败或返回结构异常才抛错。

### 4.4 `certificate`

- 业务输入：URL 编码后的裸主机名，规范化规则与 `domain` 相同。固定检查上游默认端口 443，不提供自定义端口参数。
- 中间转换：规范化为主机名后，作为 `hostname` 传给上游；不传 `port`，由上游使用默认 443。
- 上游工具及参数：`ssl_cert_check({ hostname })`。
- 业务输出：`{ hostname, port, subject, issuer, validFrom, validTo, daysRemaining, expired }`。`subject` 与 `issuer` 可能是字符串或字符串数组；`validFrom` / `validTo` 为 ISO 时间；`daysRemaining` 为整数，可为负数；`expired` 表示是否过期。
- 失败与边界：该对象只看叶证书到期与签发信息，不做 SSL Labs 全量评级、协议或漏洞检查。DNS 不存在、404 类错误映射为 `OBJECT_NOT_FOUND`；连接超时、无证书或其他上游错误映射为 `OBJECT_UPSTREAM_ERROR`。

## 5. 错误码

| code | 触发条件 |
| --- | --- |
| `OBJECT_INVALID_REF` | 地址不是字符串、缺少 `=`、类型不支持、值长度无效、百分号编码非法、URL 非 http(s) 或带用户信息、主机名格式非法、邮箱输入为空/过长/含控制字符 |
| `OBJECT_AUTH_REQUIRED` | 上游返回 401/402、付款失败、需要 API Key、API Key 无效、额度或订阅不足 |
| `OBJECT_NOT_FOUND` | 上游明确返回 404、`not found`、`NXDOMAIN`、`ENOTFOUND`、`no such host`、未知工具等 |
| `OBJECT_UPSTREAM_ERROR` | 其他上游调用异常、空响应、非 JSON 文本、`structuredContent` 非对象、成功响应字段不符合对象 Schema |

错误全部通过抛出带 `code` 的 `Error` 表达，不把工具错误伪装成业务对象数据。

## 6. 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展包目录并加载；`index.mjs` 只使用 Node 内置 `node:url`，无第三方依赖。
2. 在网关进程环境中设置 `PAPACASPER_API_KEY` 为有效的 `mcptb_...` 客户 API Key。不要把真实密钥写入文件或提交到仓库。
3. `gateway.yaml` 为四个原生工具分别建立独立 `adapter_only` 的 `mcp` 源，全部通过 `x-api-key` 访问同一个远端 MCP 端点，并都列入扩展 `papacasper-toolbelt-c083116e` 的 `mcp_sources`。
4. 超时：页面与域名工具各 45 秒，邮箱与证书工具各 30 秒；上游若更慢会由网关超时中止。
5. 若只有按次 x402 付款方式而无 API Key，当前静态头配置无法完成付款挑战，需要额外实现 x402 支付能力；本包未包含该能力。

## 7. 未实测情况

- 本包没有使用真实 API Key 对生产端点执行 `tools/call`，也没有创建任何付款；因此未验证线上工具是否与给定 revision 完全一致、实际额度/限流、生产网络可达性及返回值随时间的变化。
- 所有对象代码基于仓库源码中的工具名、输入 Schema、返回字段和错误处理方式实现；示例地址仅保证格式可解析，实际读取成功以有效付费凭据为前提。
- 上线前建议配置有效 `PAPACASPER_API_KEY` 后，依次读取四个 manifest 示例，确认分别返回对应 `type` 且字段符合 Schema；若无凭据，应预期得到 `OBJECT_AUTH_REQUIRED` 而不是业务数据。
