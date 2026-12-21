# inaturalist-1bf004be

ASG 单源适配器，面向 iNaturalist 公民科学观测与物种数据。平台身份是 iNaturalist，适配器身份是 `inaturalist-1bf004be`，两者分离。

## 上游与地址

- 上游仓库：`pipeworx-io/mcp-inaturalist`（包名 `@pipeworx/mcp-inaturalist`，版本 `0.2.1`）
- 上游 MCP 端点：`https://gateway.pipeworx.io/inaturalist/mcp`（Streamable HTTP）
- 数据来源：iNaturalist 公共 REST API `https://api.inaturalist.org/v1/`
- 本适配器实际使用的工具：`search_observations`、`search_taxa`、`top_species`；只读调用，不执行任何写操作。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入 ASG 扩展目录。
2. 将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并进网关配置，并确保 `extensions.inaturalist-1bf004be.mcp_sources` 与三个 `inat_*` 源键一致。
3. 三个源均通过远程 HTTP 访问同一上游端点，每个源绑定一个原生工具，命令由网关按 `gateway.yaml` 启动，无需本地安装 npm 包。若需本地 stdio 方式，可使用 `npx -y @pipeworx/mcp-inaturalist@0.2.1`，但本适配器默认使用远端 HTTP。

## 凭据要求

- 只读匿名调用即可工作，不要求登录；匿名额度约为每日 50 次调用。
- 如需提高额度，可申请免费 Pipeworx API key，并在 `gateway.yaml` 的远程 transport 中增加请求头 `Authorization: "env:PIPEWORX_API_KEY"`；密钥只以环境变量占位，不写入本仓库。本文不含任何实际凭据。
- 若上游出现 401/429 等错误，适配器会把上游失败信息作为调用错误返回，不会伪造数据。

## 对象与引用

- `inaturalist-1bf004be@species=<科学名或俗名>`：名称中的空格用下划线表示，例如 `species=Pandion_haliaetus`。解析时调用 `search_taxa`，优先精确匹配科学名或俗名，返回分类单元对象，并给出该物种研究级观测的关联引用。
- `inaturalist-1bf004be@observation=<查询串>`：查询串支持 `taxon_name`、`place`、`year`、`threatened`、`quality_grade`、`per_page`，例如 `observation=taxon_name=Pandion%20haliaetus&quality_grade=research`。解析时调用 `search_observations`，返回上游观测检索结果。
- `inaturalist-1bf004be@place=<地点名>`：调用 `top_species`，返回该地点最常被观测的物种排行，例如 `place=California`。
- 已知合法引用可直接冷启动 `resolve`，不依赖先前的搜索、工具列表或会话状态。
- 搜索能力 `gateway.search:inaturalist-1bf004be` 使用 `search_taxa`，返回可解析的物种引用。

## 已知限制与未实测说明

- 根据现有文档与工具签名，上游只暴露检索类工具，没有按观测 ID 或分类 ID 直接读取单个记录的工具。因此本适配器不生成单条观测的自造引用；`observation` 对象表示带检索条件的观测结果集，`species` 对象通过名称而非数字 ID 寻址。
- 上游工具的具体返回字段未在材料中给出 Schema；实现按常见列表键（`results`、`taxa`、`observations`、`species`、`data`）做防御式提取，并对缺失列表或错误响应抛错。
- 全部实现仅依据所给文档与包说明编写，未对上游端点进行真实联网实测；实际匿名额度、限流行为和返回结构可能随上游版本变化。
