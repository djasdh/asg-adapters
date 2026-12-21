# Strata 学术论文适配器

- 适配器 ID：`strata-academic-paper-search-f79e4041`
- 上游平台：Strata Academic Paper Search（`qhuanwrites/strata-mcp`）
- 上游 MCP 地址：`https://strataagent.pythonanywhere.com/mcp/papers`
- 上游工具：`search_academic_papers`，文档描述为检索 2.5 亿篇以上学术论文，返回标题、作者、年份、发表 venue、被引次数、DOI 等元数据。
- 适配器只读，仅调用上述搜索工具，不调用任何写操作。

## 对象与地址

论文对象地址格式：

`strata-academic-paper-search-f79e4041@paper=<DOI 或 OpenAlex Work ID>`

示例：

`strata-academic-paper-search-f79e4041@paper=10.1038/nature14539`

对象数据包含规范化后的 `id`、标题、作者、年份、venue、被引次数、DOI、OpenAlex ID、摘要和链接。地址解析支持 DOI（含 `https://doi.org/` 前缀）和 `W` 开头的 OpenAlex Work ID。上游没有提供独立的按 ID 获取论文工具，因此 `resolve` 使用同一搜索工具按 DOI 或 OpenAlex ID 冷启动定位并校验返回结果。

## 搜索

提供搜索入口 `gateway.search:strata-academic-paper-search-f79e4041`，可直接查询标题、作者、主题或 DOI。搜索结果只返回能从上游元数据中确认 DOI 或 OpenAlex ID 的论文引用，不生成不可解析的引用。

## 部署

通过网关的远端 Streamable HTTP MCP 源接入，无需安装本地 npm 包。`gateway.yaml` 将原生工具 `search_academic_papers` 单独绑定为一个 `adapter_only` 实例，并挂到本适配器扩展下。

## 凭据与额度

上游 README 声明无需 API Key 或注册。主站免费额度为每 IP 每天 500 次调用，超出后按 0.01 USDC/次通过 x402 付费（Base 或 Solana）。论文端点是否完全共用该额度未在材料中单独说明。本适配器不包含任何实际凭据；若上游返回 401/403 会映射为 `OBJECT_AUTH_REQUIRED`，若返回 402/429/额度错误会映射为 `OBJECT_RATE_LIMITED`。

## 未实测说明

本适配器未对上游发起真实请求，依据的是公开仓库 README、MCP Registry 元数据和所给服务端节选。材料没有给出 `search_academic_papers` 的完整输入/输出 JSON Schema，也没有给出论文端点专用的服务端实现；当前实现按 `query` 入参调用搜索，并对常见 JSON 返回结构（数组、`results`/`papers`/`works`/`items`/`data` 等）做归一化。部署前应实测确认参数名、返回字段及 DOI 查询行为。
