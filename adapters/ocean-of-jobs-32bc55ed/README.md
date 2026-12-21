# Ocean of Jobs 适配器

适配器 ID：`ocean-of-jobs-32bc55ed`。

## 上游与地址

- 上游：Ocean of Jobs，公共职位库，文档称收录约 22,000 家公司的职位。
- 官网：<https://oceanofjobs.com>
- MCP 地址：<https://oceanofjobs.com/mcp>
- 传输方式：Streamable HTTP，远端服务。
- 仓库：`guyvolvo/oceanofjobs`，证据中的修订为 `310ff7bc5a6de7ade4174e9b1ddb4eec2848e06c`。

适配器只通过 `ctx.mcp.call` 调用上游的三个只读工具：

- `search_jobs`：按关键词等条件搜索职位。
- `get_job`：读取一条职位的完整描述、申请链接及同一职位的其他刊登信息。
- `get_company`：按公司名称或域名查询雇主信息。

## 部署

将本目录的 `asg-extension.json`、`index.mjs` 交给 ASG 网关加载，并把 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并到网关配置。三个原生工具各自绑定一个独立来源实例，全部归入 `ocean-of-jobs-32bc55ed` 扩展。网关需要能够访问 `https://oceanofjobs.com/mcp`。

## 对象与搜索

- `company`：地址为 `ocean-of-jobs-32bc55ed@company=domain:<域名>` 或 `ocean-of-jobs-32bc55ed@company=name:<名称>`，分别调用 `get_company` 的域名或名称查询。名称和域名中的特殊字符需要 URL 编码；适配器内部会解码后传给上游。
- `listing`：地址为 `ocean-of-jobs-32bc55ed@listing=<URL 编码的上游职位 ID>`。适配器调用 `get_job` 读取该职位。若返回数据中有可识别的公司信息，会附带指向 `company` 的链接。
- 搜索：搜索入口 ID 为 `gateway.search:ocean-of-jobs-32bc55ed`。它调用 `search_jobs`，最多取 25 条，并把带有可识别职位 ID 的结果转换为单行 `text` 与 `listing` 引用。无法识别 ID 或内容的结果会被丢弃，不会生成不可解析的引用。

manifest 中的示例用于展示地址格式；节选材料没有给出可验证的真实职位 ID，因此示例职位 ID 不保证当前存在或在招。要获得真实可读取的职位引用，应先通过搜索入口查询。

## 凭据要求

文档明确说明 MCP 服务无需 API key 或账户，因此网关配置没有 `Authorization` 请求头，也不需要密钥环境变量。

上游有公共配额和缓存策略：每个工具单次最多返回 25 条，偏移上限为 200；响应可能被边缘缓存最多五分钟；每日免费额度耗尽后，在 00:00 UTC 前会返回 JSON-RPC 错误。额度错误会作为上游错误暴露给调用方，适配器不做写操作，也不绕过配额。

## 未实测情况

本适配器未连接真实上游进行在线实测。材料只给出了工具名称、用途和部分行为说明，没有提供三个工具的完整输入、输出 JSON Schema。因此实现中采取了以下保守处理，但仍属于未验证假设：

- 搜索请求使用 `{ query, limit }` 参数。
- `get_job` 先尝试 `id`，仅在错误看起来是参数或 Schema 校验问题时有限重试 `job_id`、`jobId`。
- `get_company` 按公司地址类型先传 `domain` 或 `name`，仅在参数或 Schema 校验错误时重试 `query`、`company`。
- 响应优先读取 `structuredContent`，否则解析首个文本内容块中的 JSON，并校验其为对象。
- 搜索结果仅从数组或常见字段 `jobs`、`results`、`items`、`listings`、`data` 中提取；职位 ID 从 `id`、`job_id`、`jobId`、`listing_id` 中提取。

如果上游实际 Schema 与上述假设不一致，需要根据真实的工具 Schema 调整参数与响应映射。
