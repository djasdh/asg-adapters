# CitePulse 适配器

- 适配器 ID：`citepulse-3ddd325e`
- 上游：CitePulse MCP（`io.github/M1Vj/citepulse-mcp`，版本 `1.0.0`）
- 上游地址：`https://citepulse-mcp.bjmabansag22.workers.dev/mcp`
- 上游传输：Streamable HTTP MCP
- 部署方式：网关通过远端 HTTP 直接连接上游，无需安装本地包或容器。`gateway.yaml` 分别绑定 `verify_doi_and_citation` 与 `search_papers_structured` 两个原生工具。

## 提供的对象与搜索

- `citation=doi:<DOI>`：调用 `verify_doi_and_citation`，返回该 DOI 的核验凭证对象。
- `paper=doi:<DOI>`：通过 `search_papers_structured` 以 DOI 为查询词搜索，并要求返回记录的 DOI 与请求 DOI 完全匹配；返回论文记录，并附带可解析的 `citation` 链接。
- 搜索入口 `gateway.search:citepulse-3ddd325e`：调用 `search_papers_structured`，将含 DOI 的论文结果转换为 `paper` 引用，单行文本包含标题、作者、年份、发表位置与 DOI。缺少 DOI 的结果不会生成不可解析的引用。

只实现了有文档依据且可独立定位的 DOI 场景。标题核验、引用关系扩展、批量参考文献审计以及非 DOI 引用未在本适配器中暴露。所有操作均为只读，不调用写操作。

## 凭据与计费条件

上游 README 说明 Worker 默认采用 `hybrid` 支付模式，可按部署情况要求 `Authorization: Bearer`、`X-API-Key`、`X-RapidAPI-Proxy-Secret` 或 x402 支付。是否可匿名访问、免费额度以及实际计费行为取决于当前公网部署，不能仅凭仓库文档确认。

本适配器不假定存在任何可用凭据，`gateway.yaml` 未预置认证头。如果实际部署返回 `401`、`402`、`403` 或支付相关错误，需要在网关的 transport headers 中通过 `env:变量名` 注入由部署方提供的凭据；本仓库不包含也不应写入实际密钥。此类失败会被映射为 `OBJECT_AUTH_REQUIRED`，搜索入口返回 `ok:false` 且错误类型为 `auth`。

## 解析与限制说明

- 引用对象直接保存上游 `structuredContent`（或文本内容解析后的 JSON）中的核验凭证，不修改凭证内容，也不重新计算 `receipt_sha256`。
- 上游工具成功返回包含 `not_found` 等核验结论的凭证时，仍作为 `citation` 对象返回，不把索引未命中当作工具错误。
- 论文搜索响应未在给定材料中给出完整 Schema。实现兼容数组结果及常见的 `results`、`papers`、`items`、`works` 等数组字段，并递归检查一层 `data` 或 `result`；若实际返回结构与这些字段均不匹配，会明确报 `UPSTREAM_INVALID_RESPONSE`，不会伪造论文记录。
- 论文对象依赖上游搜索能以 DOI 精确命中；若搜索未返回相同 DOI，返回 `OBJECT_NOT_FOUND`。此时仍可单独解析对应的 `citation` 对象。
- 搜索数量限制为 1–25，默认 10，受上游 `search_papers_structured` 的 `limit` 约束。

## 未实测情况

本次交付未对公网 Worker 或本地部署执行真实网络调用，也未验证当前部署的支付模式、认证要求、实际响应字段、限流行为与超时表现。代码仅依据任务提供的 CitePulse README、工具参数说明和 MCP 注册信息编写；首次部署后应使用 `10.1038/nature12373` 实测 `citation`、`paper` 与搜索入口，并根据实际错误配置凭据或调整超时。
