# Pondlog iNaturalist ASG 单源适配器

## 上游与地址

- 上游服务器：Pondlog iNaturalist，注册名 `io.github.andrewschristison/pondlog-inaturalist`，仓库 `andrewschristison/pondlog`，修订 `0a2aecbf28fd65bc70753d63e9e1a63fb4506ad4`。
- 上游包：`@pondlog/mcp-inaturalist@0.1.3`，通过 npm 发布，stdio 传输，使用 `npx -y @pondlog/mcp-inaturalist@0.1.3` 启动。
- 适配器身份：`pondlog-inaturalist-eba24cb5`；平台身份为 iNaturalist / Pondlog，二者分开。
- 可寻址对象：
  - `pondlog-inaturalist-eba24cb5@observation=<id>`：单条观察。
  - `pondlog-inaturalist-eba24cb5@species=<id>`：分类单元（物种及其上级分类）。
  - `pondlog-inaturalist-eba24cb5@place=<id>`：地点。
  - `pondlog-inaturalist-eba24cb5@observations=taxon=<id>`：按分类单元筛选的观察集合。
  - `pondlog-inaturalist-eba24cb5@observations=place=<id>`：按地点筛选的观察集合。
  - 集合地址可追加 `&page=<n>` 翻页，例如 `pondlog-inaturalist-eba24cb5@observations=taxon=3&page=2`。
- 搜索入口：`gateway.search:pondlog-inaturalist-eba24cb5`，综合搜索分类单元、地点和观察记录，返回上述可解析引用。搜索结果文本为单行。

## 部署

将 `gateway.yaml` 片段合并到网关配置中，并将 `index.mjs`、`asg-extension.json` 放入扩展目录。所有上游工具均以 `adapter_only: true` 绑定，只通过 `ctx.mcp.call` 访问，不直接读写文件或网络。适配器仅使用只读工具：按 ID 读取观察、分类单元、地点，以及搜索分类单元、地点和观察。

## 凭据要求

- 上游 README 的示例明确标注 iNaturalist MCP 无需 API key：`npx -y @pondlog/mcp-inaturalist # no key`。
- 本适配器没有配置任何密钥、请求头或环境变量占位符，不包含实际凭据。
- 若上游或 iNaturalist 后续调整公开访问策略、限流策略或引入鉴权，需要重新评估凭据配置；当前材料没有提供需要登录的证据，因此未假设可用凭据。

## 未实测与风险说明

- 本适配器未在真实网关和真实 npm 包上联调实测，仅依据所给固定任务、注册表清单、README 与包元数据编写。
- 材料只说明上游有 9 个工具，但没有给出逐工具名称、入参字段或返回 Schema。当前 `gateway.yaml` 绑定的 `get_observation`、`get_taxon`、`get_place`、`search_observations`、`search_taxa`、`search_places` 是依据 iNaturalist API 与上游 README 命名习惯作出的推定，上线前必须用真实上游的 `tools/list` 与实际调用核验工具名、参数名和返回包装结构。若名称不一致，应只修改 `gateway.yaml` 的 `tool` 和 `index.mjs` 中对应的 `SOURCES` 映射，不应添加猜测性的写操作或未证实接口。
- 搜索参数同时携带 `q`/`query`、`per_page`/`perPage`/`limit`，集合筛选同时携带下划线与驼峰参数，以兼容常见命名；这同样需要在实测后收敛为上游真实 Schema 字段。
- 返回解析优先使用 `structuredContent`，其次解析首个文本内容中的 JSON；若真实上游只返回面向 LLM 的自然语言摘要，适配器会报 `UPSTREAM_INVALID_RESPONSE`，需要调整解析。
- 清单中的示例 ID 仅用于展示合法地址格式，不保证对应真实存在的观察、物种或地点；实际使用应以搜索返回的引用或已确认存在的 ID 为准。
- 上游返回的工具错误 `isError` 会作为失败抛出，并尽量区分 `OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED` 与 `UPSTREAM_ERROR`；不会把工具错误当成业务对象返回。
- 分页依赖上游返回 `total_results` 或完整的一页结果；若上游不返回总数且最后一页恰好满页，可能额外给出一个空下一页引用。
