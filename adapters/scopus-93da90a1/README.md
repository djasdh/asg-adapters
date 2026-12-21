# Scopus 单源适配器（scopus-93da90a1）

## 上游与地址

- 上游项目：[Anddrrew/scopus-mcp](https://github.com/Anddrrew/scopus-mcp)
- 固定修订：`e08906228360dd67d8937a3c5596ae44efeecfeb`
- npm 包：`scopus-mcp@0.5.1`，通过 `npx` 以 stdio MCP 启动
- 实际数据接口：Elsevier Scopus API（`api.elsevier.com`），由上游 MCP 访问
- 平台适配器身份：`scopus-93da90a1`；Scopus/Elsevier 是上游平台，不是本适配器身份

## 可寻址对象

- `scopus-93da90a1@publication=<EID>`：按 Scopus EID 读取单篇文献，例如 `2-s2.0-84937859924`。
- `scopus-93da90a1@profile=author:<authorId>`：按 Scopus 作者 ID 读取作者档案。
- `scopus-93da90a1@profile=affiliation:<affiliationId>`：按 Scopus 机构 ID 读取机构档案。
- `scopus-93da90a1@citation=<EID>`：读取该文献的年度被引概览。
- `scopus-93da90a1@metric=doi:<DOI>`：按 DOI 读取 PlumX 指标。

manifest 中的具体 ID 仅展示地址格式，不保证示例 ID 在 Scopus 中存在。文献对象会根据上游返回结果附带引文、PlumX、第一作者和第一机构链接；这些链接只在对应字段存在且格式有效时生成。作者/机构档案通过 `author_search` 的 `AU-ID(...)`、`affiliation_search` 的 `AF-ID(...)` 冷启动定位，不依赖先前调用或会话。

## 搜索

提供搜索入口 `gateway.search:scopus-93da90a1`，内部调用 `scopus_search`，使用 Scopus 查询语法检索文献，返回的每条结果都是可直接 `resolve` 的 `publication` 引用。召回量由 `recallLimit` 控制，单次最多 25 条；适配器不返回不可解析的链接。

## 部署

1. 运行环境需要 Node.js 22.22.0 或更高版本以及 npm。
2. 将 `gateway.yaml` 合并到网关配置，并确保五个 `scopus_93da90a1_*` 源与扩展 `scopus-93da90a1` 位于对应配置段。
3. 为网关进程设置 `ELSEVIER_API_KEY`。该值从 Elsevier Developer Portal 获取，不写入本文件或仓库。
4. 如机构提供机构令牌，还需在网关环境中设置 `ELSEVIER_INST_TOKEN`，并在各源的 `transport.env` 中增加 `ELSEVIER_INST_TOKEN: "env:ELSEVIER_INST_TOKEN"`。
5. 启动网关后，使用 manifest 中的对象地址或搜索入口访问。

## 凭据与权限

本适配器使用的 `scopus_search`、`author_search`、`affiliation_search`、`citation_overview`、`plumx_metrics` 均需要 `ELSEVIER_API_KEY`。可检索的数据、引文和 PlumX 指标还取决于 Elsevier 订阅、机构网络及机构令牌。缺失或无效凭据时，适配器返回 `OBJECT_AUTH_REQUIRED`。上游的 `subject_classifications` 不需要 API Key，但它未作为独立业务对象纳入本适配器。

本文不包含任何实际密钥或令牌。

## 未实测情况

- 本适配器未在真实 Elsevier API Key、订阅或机构网络下实测，也未在网关中实际启动上游 MCP。
- `publication` 与两种 `profile` 的定位依赖上游搜索工具接收 `query`、`count`、`start`，并分别使用 `EID(...)`、`AU-ID(...)`、`AF-ID(...)` 查询。
- `citation_overview` 按 `{ eid }` 调用，`plumx_metrics` 按 `{ identifier, id_type: "doi" }` 调用；这是根据工具说明和 Elsevier 常见参数作出的实现假设。若 `scopus-mcp@0.5.1` 的实际输入 Schema 不同，相应对象会返回 `OBJECT_UPSTREAM_ERROR`，需要按上游 `docs/tools/citation-overview.md` 与 `docs/tools/plumx-metrics.md` 核对后调整参数。
- 未实现分页集合和写操作；搜索只读取一页。
