# INSPIRE-HEP 适配器（cern-inspire-06ce847b）

## 上游与地址

- 上游 MCP：`@cyanheads/cern-inspire-mcp-server`，版本 `0.4.0`
- 上游工具来源：`cern_inspire_get_paper`、`cern_inspire_search_literature`、`cern_inspire_get_citation_summary`
- 公开托管地址：`https://cern-inspire.caseyjhand.com/mcp`
- 适配器 ID：`cern-inspire-06ce847b`
- 本适配器只读，不调用导出、写操作或其他未使用的上游工具。

## 业务对象

- `cern-inspire-06ce847b@paper=451647`：读取一篇 INSPIRE-HEP 文献。地址中的标识可直接使用 recid、arXiv ID、DOI 或上游支持的文献 URL；返回论文记录，并在能取得 recid 时关联到施引文献集合。
- `cern-inspire-06ce847b@citation=451647`：读取该文献的施引文献集合，底层使用 `citedby:recid:<recid>` 查询论文列表；第 2 页使用 `cern-inspire-06ce847b@citation=451647&page=2`。集合中的每一行都是可继续读取的论文引用。
- `cern-inspire-06ce847b@metric=query:higgs`：读取作者或文献查询的引用指标摘要。作者形式为 `cern-inspire-06ce847b@metric=author:<作者标识>`，文献查询形式为 `cern-inspire-06ce847b@metric=query:<INSPIRE 查询>`。

以上地址都可冷启动读取，不依赖之前的搜索、会话或工具列表。对象导航链为：论文 → 施引文献集合 → 施引论文。

## 搜索

适配器提供 `gateway.search:cern-inspire-06ce847b`，直接检索 INSPIRE-HEP 论文。支持自由文本和 INSPIRE 查询语法，例如 `higgs boson`、`t higgs and topcite 500+`。搜索结果只返回可解析的论文对象引用；没有 recid 的异常命中不会生成引用。`recallLimit` 会映射为上游 `size`，并限制在 1 到 50 之间。

## 部署与凭据

`gateway.yaml` 使用固定 npm 包的 stdio 启动方式，每个原生工具分别绑定一个独立实例：

```text
npx -y @cyanheads/cern-inspire-mcp-server@0.4.0
```

无需 API Key、Token 或登录凭据。运行时需要可执行 `npx`、可访问 npm 注册表，并能访问 INSPIRE-HEP 上游服务。公开托管地址也可作为 `type: http` 的远端 MCP 使用，本片段未启用该方式。

`gateway.yaml` 中的扩展键和源键使用符合键名规则的下划线形式 `cern_inspire_06ce847b`；manifest 的 `id`、对象地址前缀和搜索能力 ID 仍保留原始 adapterId `cern-inspire-06ce847b`。

INSPIRE 对单一地址有约每 5 秒 15 次请求的限制，上游会排队；并发过多时可能返回可重试的限流错误，此时搜索会返回失败结果，对象读取会抛错。

## 未实测情况

- 当前环境未实际启动 npm 包、未连接公开托管端点，也未对三个对象地址做在线端到端验证。
- `cern_inspire_get_citation_summary` 的 `author`、`query` 参数名依据文档语义接入，未取得完整输入 Schema；若上游实际字段名不同，需要调整 `resolveMetric`。
- 上游结构化响应的部分字段名按文档描述做兼容提取，包括论文列表的 `hits`/`results`/`papers`/`items`、命中记录的 `recid`/`control_number`，以及指标外层可能的 `summary`/`metric`/`data` 包装；未实测真实响应的具体包装层级。
- `citedby:recid:<recid>` 依据上游说明中的 `citedby:` 子句用法实现，未在在线服务上验证示例 recid 的返回页数与字段。
- BibTeX/LaTeX 导出、作者搜索、机构搜索、实验搜索、HEPData 搜索等能力不在本次对象范围内，未实现。
