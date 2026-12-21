# Jaybird Digital 域名可用性适配器

## 身份与范围

- 上游平台：Jaybird Digital，远程 MCP 地址 `https://jaybirddigital.com/api/start/mcp`。
- 适配器 ID：`jaybird-digital-8ce2d34a`，与 manifest 的 `id`、`gateway.yaml` 中 `extensions` 的键一致。
- 搜索运行时：`group` 为 `gateway.search`，`name` 为 `jaybird-digital`，因此 `id` 为 `gateway.search:jaybird-digital`。该名称只用于搜索运行时身份，不替代适配器 ID。
- 仅适配公开只读工具 `search_domains`。未把上游的建站、改文件、上传图片、删除、手机检查等写入或管理工具包装成业务能力；需要登录的 `list_sites` 也未纳入。

## 业务输入与输出

### 搜索

- 输入：`query`，一个非空检索词，可以是域名或与域名相关的业务关键词。
- 输出：候选域名数组，每项包含：
  - `ref`：可直接读取的域名对象地址；
  - `text`：单行说明，包含域名、可注册状态和是否溢价。
- 召回数量优先使用调用方传入的 `options.recallLimit`；未提供或不是正整数时默认最多返回 12 项，并受上游实际返回数量限制。
- 上游失败、返回结构异常或搜索词为空时，返回 `{ok:false, latencyMs, error:{kind:"api", message}}`。

### 域名对象读取

- 地址格式：`jaybird-digital-8ce2d34a@domain=<hostname>`，例如 `jaybird-digital-8ce2d34a@domain=example.com`。
- 输入：已知对象地址。读取不依赖之前的搜索、会话或工具列表。
- 输出：`{type:"domain", data:{name, available, premium}}`。
  - `name`：规范化后的小写域名；
  - `available`：上游给出的布尔可注册状态；
  - `premium`：仅有上游明确返回 `true` 时为 `true`，否则为 `false`。
- 地址格式非法时抛出带 `OBJECT_INVALID_REF` 的错误；上游没有在候选结果中给出该精确域名时抛出 `OBJECT_NOT_FOUND`；上游工具错误或响应不可解析时抛出带 `OBJECT_UPSTREAM_ERROR` 或 `OBJECT_UPSTREAM_INVALID` 的错误。

## 上游工具与中间转换

- 绑定工具：`search_domains`，网关源实例名 `jaybird_search_domains`。
- 调用方式：通过 `ctx.mcp.call("jaybird_search_domains", {query})` 只读调用；对象读取和搜索共用同一个调用路径。
- 参数转换：
  - 搜索直接把去除首尾空白的 `query` 传给上游。
  - 对象读取先把 `domain=<hostname>` 解析为小写主机名，再以该主机名作为 `query` 查询，并只接受名称与请求主机名完全一致的候选，不把近似候选当成目标对象。
- 响应解析：
  - 优先使用 MCP 结果的 `structuredContent`；没有时解析首条 `text` 内容中的 JSON。
  - 候选数组可以是顶层数组，也可以位于 `domains`、`results`、`items`、`candidates` 或 `suggestions` 字段。
  - 候选名称字段接受 `name` 或 `domain`；`available` 必须是布尔值；`premium` 仅在明确为 `true` 时记为 `true`。
  - 返回后统一规范化为小写域名和布尔字段，并过滤换行后生成单行搜索文本。
- 对象地址、搜索候选地址均由适配器生成，不向调用方暴露上游内部字段或调用参数。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放在同一扩展目录，入口为 `index.mjs`。
2. 将 `gateway.yaml` 合并到网关配置的 `search.sources` 与 `extensions` 中；源实例名和扩展键不要改名。
3. `index.mjs` 是单文件 ESM，无第三方依赖，不需要构建。
4. 扩展只使用 `ctx.mcp.call` 访问上游，不直接读写文件或发起其他网络请求。

## 凭据要求

- `https://jaybirddigital.com/api/start/mcp` 的公开工具无需账号、API Key 或支付即可开始使用，因此本适配器未配置认证头。
- 上游也支持可选 OAuth 登录，但本适配器没有使用需要登录的能力，不依赖该登录状态。
- `list_sites` 等账号能力需要登录，本适配器未绑定。

## 未实测说明

- 以上实现仅依据任务给出的上游说明、工具列表和响应语义编写，未连接真实上游进行端到端调用验证。
- 上游文档节选没有给出 `search_domains` 的完整 JSON Schema；实现按检索工具语义使用 `query` 参数，并对常见候选数组包装和名称字段做兼容解析。若实际部署时上游字段名不同，需要按真实响应调整解析，不能把解析失败伪装成空结果。
- 当前只验证了代码结构和接口契约的自洽性，可用性结论始终以上游实时返回为准。
