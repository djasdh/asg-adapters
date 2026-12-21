# EBI Search 数据库适配器

适配器 ID：`ebi-search-e0d3d48f`。

## 上游

- 上游服务：EBI Search，MCP 服务名 `io.github.ebi-wp/ebisearch-mcp`，版本 `0.31.0`。
- MCP 地址：`https://www.ebi.ac.uk/ebisearch/mcp`，使用 Streamable HTTP。
- 仓库：https://github.com/ebi-wp/ebisearch-mcp
- 上游提供只读工具：`ebi_ebisearch_get_matching_domains`、`ebi_ebisearch_get_matching_entries`、`ebi_ebisearch_get_entries_by_id`、`ebi_ebisearch_get_cross_references`、`ebi_ebisearch_get_instructions`。

## 对象与地址

本适配器声明一个可独立寻址对象 `database`，表示 EBI Search 的检索域（数据库），例如 UniProt、InterPro。

地址格式：

```text
ebi-search-e0d3d48f@database=<domain>
```

可用示例：

```text
ebi-search-e0d3d48f@database=uniprot
ebi-search-e0d3d48f@database=interpro
```

读取 `database` 时，适配器调用 `ebi_ebisearch_get_instructions` 并传入该域，返回域标识以及该域可检索的字段列表；若上游返回域名称或说明，也会一并保留。字段名、说明和排序均来自上游响应，适配器不伪造数据。已知域标识可直接冷启动读取，不依赖搜索或历史会话。

## 搜索

适配器提供搜索入口 `gateway.search:ebi-search-e0d3d48f`。搜索时调用 `ebi_ebisearch_get_matching_domains`，返回对检索有命中的数据库域引用。每条结果的 `text` 为单行文本，包含域名称或标识、类别、说明以及上游给出的命中数（若存在）。

搜索结果是 `database` 对象，不是数据库条目。当前适配器没有声明条目对象，因此未对上层暴露 `get_matching_entries`、`get_entries_by_id` 和 `get_cross_references` 的对象读取能力；这些原生工具仍在网关中只读绑定，供后续扩展使用。跨库关联属于上游条目之间的关系，本适配器不会在 `database` 对象上生成无法解析的 `links`。

## 凭据要求

无需账号、API Key 或其他凭据。上游为公开只读服务，`gateway.yaml` 没有配置任何认证头或环境变量。适配器仅调用只读工具，不执行写操作。

## 部署

`gateway.yaml` 为五个原生工具分别建立独立的 MCP 源实例，全部标记为 `adapter_only: true`，并统一挂到扩展 `ebi-search-e0d3d48f` 的 `mcp_sources`。所有实例都通过远端 HTTP 访问同一个 EBI Search MCP 地址，超时时间为 30 秒，无需本地安装上游服务。

部署环境需要允许网关访问 `https://www.ebi.ac.uk`，并支持 MCP Streamable HTTP。若网络不可达，读取和搜索都会失败，适配器不会回退到其他数据源或本地伪造数据。

## 未实测情况

本适配器依据上游仓库 README、服务注册信息和工具说明编写，未在真实网关上对线上服务做端到端实测。实现使用了文档中明确出现的工具名和 `query`、`domain` 调用参数，并对常见响应包装形式做了兼容解析；未取得上游完整的输入、输出 JSON Schema。若上游调整工具参数名、响应字段名或错误文本，可能需要同步调整 `index.mjs`。上游的重试、限流和具体字段含义以 EBI Search 服务为准。
