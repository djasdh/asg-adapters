# 日本政府补贴与 e-Gov 法令查询适配器

## 上游与地址

- 适配器 ID：`japan-gov-subsidies-e-gov-law-v2-202-a5fb15da`
- 上游项目：`yatagarasu-lab/streamcraft-jp-gov-mcp`（revision `10485acd0ca0accb9f49f0753a237c4d40bfe5d9`）
- 上游 MCP 地址：`https://fortune-linebot-rrwjs5trvq-an.a.run.app/mcp`
- 上游传输方式：Streamable HTTP MCP
- 本适配器使用的原生工具：`search_japan_laws_egov`

上游材料将该工具描述为 Digital Agency e-Gov Law API v2 的法令标题检索，文档示例参数为 `{"q":"労働安全衛生法","limit":3}`。

## 提供的对象与搜索

- 对象类型 `law`：表示检索到的一部日本法令。
- 引用格式：`japan-gov-subsidies-e-gov-law-v2-202-a5fb15da@law=<关键词>[&id=<法令ID>]`
- 示例：`japan-gov-subsidies-e-gov-law-v2-202-a5fb15da@law=労働安全衛生法`
- 解析时无 `id` 则返回关键词命中的第一条法令；带 `id` 时在检索结果中确认该 ID 后才返回，否则抛出 `OBJECT_NOT_FOUND`。关键词建议使用 URL 编码，避免包含 `&` 等分隔符。
- 搜索入口：`gateway.search:japan-gov-subsidies-e-gov-law-v2-202-a5fb15da`，用标题关键词调用同一上游工具，返回形如 `japan-gov-subsidies-e-gov-law-v2-202-a5fb15da@law=<编码关键词>&id=<法令ID>` 的引用；若响应未暴露可用 ID，则返回仅含关键词的引用。

## 部署

将本目录的 `asg-extension.json`、`index.mjs`、`gateway.yaml` 交由 ASG 加载即可。运行环境需能通过 HTTPS 访问上游地址，无需安装额外依赖。网关中的每个原生工具单独绑定一个 `mcp_sources` 实例，本适配器只绑定 `search_japan_laws_egov`。

## 凭据要求

上游项目 README 标注当前为 Open Beta，无需 API Key；免费额度为每个 IP 每天 25 次上游工具调用，另有可选的商业 Pro API Key。适配器当前不发送任何认证信息，也不包含实际凭据。若上游后续要求认证，需要在 `gateway.yaml` 的传输配置中增加 `Authorization: "env:变量名"` 形式的请求头，并由部署环境注入对应环境变量。上游限流或可用性变化可能导致调用失败，此时适配器返回上游错误信息。

## 未实测与范围说明

- 编写时未对上游进行实际调用，以上能力依据任务提供的 README、示例和 MCP 元数据；实际响应结构、字段名、限流和在线状态未经验证。
- 响应解析兼容 `structuredContent`、JSON 文本内容及常见的 `items`/`laws`/`results`/`data`/`records` 包装；若返回结构不符合这些形式，会按“无法定位法令”报错，不会伪造数据。
- `search_japan_subsidies` 和 `search_japan_law_clauses_egov` 在节选中未提供服务端参数 Schema，因此未实现，避免猜测参数名；三个 2027 年合规检查/模拟工具属于计算工具而非可独立寻址的数据对象，也未纳入。
