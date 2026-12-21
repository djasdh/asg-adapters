# TrustyData 适配器（trustydata-ca7ea771）

## 上游与地址

- 上游：TrustyData，MCP 注册名 `app.trustydata/trustydata`，版本 `1.11.0`。
- 代码仓库：`https://github.com/htristram/trustydata-mcp-server`（公开仓库主要承载服务元数据，服务本身为托管远端）。
- 官网与文档：`https://trustydata.fr`、`https://trustydata.fr/docs/`。
- MCP 地址：`https://mcp.trustydata.app/mcp`，传输方式为 Streamable HTTP。
- 数据来源：法国 BAN、INSEE、SIRENE、IGN、OpenStreetMap 等公开数据。

## 部署方式

本适配器不安装或启动本地 npm 包，直接通过网关的 HTTP MCP 传输连接托管服务。`gateway.yaml` 为三个实际使用的原生工具分别绑定一个实例：

- `verify_address`：按地址文本核验和规范化地址，用于 `address` 对象的冷启动读取。
- `search_address`：按关键词检索地址，用于搜索。
- `search_company`：按名称或 SIREN/SIRET 检索企业及机构，用于搜索和 `company` 对象的精确编号解析。

三个实例均设置 `adapter_only: true`，并挂载到扩展 `trustydata-ca7ea771`。

## 凭据要求

上游 README 明确说明该服务使用 OAuth 2.1，需要登录 TrustyData 账号；不同工具还可能有最低套餐要求，例如 `search_company` 的邻近搜索需要 Growth 套餐。`gateway.yaml` 未写入任何静态密钥，也没有伪造 `Authorization` 头。部署时需由网关按其支持的远端 MCP OAuth 流程配置对 `https://mcp.trustydata.app/mcp` 的授权；若未完成授权，读取和搜索可能因上游鉴权失败而报错。本交付不包含任何实际凭据。

## 对象

- `trustydata-ca7ea771@address=<adresse>`：引用键是地址文本。读取时调用 `verify_address`，返回 BAN 核验结果；上游明确说明空结果代表未匹配，因此空结果映射为 `OBJECT_NOT_FOUND`。示例 `1 rue de la Paix, 75002 Paris` 是真实存在的巴黎地址表达。
- `trustydata-ca7ea771@company=<siren|siret>`：引用键是 9 位 SIREN 或 14 位 SIRET。读取时调用 `search_company`，从结果中精确匹配编号，避免依赖历史搜索或会话。示例 `441639465` 是 Renault 的公开 SIREN。
- 未提供 `email` 对象：节选仅说明了邮件地址检查的业务能力，没有给出对应原生工具名、输入字段或输出结构；按照不猜测上游接口的原则暂不实现。若后续补充该工具 Schema，可再增加。

## 搜索

搜索入口为 `gateway.search:trustydata-ca7ea771`，同时调用 `search_address` 和 `search_company`，把两类结果交错合并后返回单行文本和可解析引用。单个上游失败时保留另一侧结果；两侧都失败时返回 `{ok:false}`。`recallLimit` 会被限制在 1 至 30，默认 10。地址结果使用结果中的标签、格式化地址或地址名称作为引用键；企业结果优先使用 SIREN，其次使用 SIRET。

## 未实测与注意事项

- 生成环境没有 TrustyData 账号和 OAuth 凭据，因此未对上游进行任何实际调用或端到端验证。
- 参数名 `address`、`query` 以及返回数组字段来自公开 README 对工具语义的描述和通用命名，未从在线工具 Schema 实测。若上游实际字段不同，需要按真实 Schema 调整。
- 解析逻辑优先读取 `structuredContent`，并兼容 `content[].text` 中的 JSON 文本；同时兼容常见的 `results`、`items`、`addresses`、`companies` 等数组字段。真实响应结构仍应以授权后的调用结果为准。
- 适配器只调用读取/检索类工具，不调用任何写操作。
