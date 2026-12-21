# GBIF 物种与数据集适配器

## 上游
- 名称：GBIF Biodiversity & ESG Species MCP
- 仓库：https://github.com/theluckystrike/gbif-biodiversity-esg-species-mcp
- 版本：1.0.1
- MCP 地址：https://gbif-biodiversity-esg-species-mcp.lipmichal.workers.dev/mcp
- 传输方式：远端 Streamable HTTP

## 对象与能力
- `species`：通过 GBIF 数字物种键读取物种详情，例如 `gbif-biodiversity-esg-species-868a1c6e@species=5219404`。
- `dataset`：通过 GBIF 数据集 UUID 读取数据集详情，例如 `gbif-biodiversity-esg-species-868a1c6e@dataset=7ddf754f-d193-4cc9-b351-99906754a03b`。
- 搜索：提供 `gateway.search:gbif-biodiversity-esg-species-868a1c6e`，按名称查询并返回物种引用，结果正文为单行文本。

## 部署
将 `gateway.yaml` 合入网关配置后重启网关即可。该片段将三个上游工具分别绑定为 `gbif_species_search`、`gbif_species_get`、`gbif_dataset_get`，适配器只读取、不调用写操作。

## 凭据要求
公开注册信息中该远端未声明认证或请求头，因此配置中没有凭据占位符，也不需要新增密钥。若上游后续开启认证，应通过网关支持的 `env:变量名` 方式注入，不要把真实凭据写入配置或仓库。

## 未实测与部署前核对
- 本适配器尚未对真实上游进行联网实测；物种和数据集示例键为真实 GBIF 键，但未验证上游当前返回内容。
- 给定节选没有包含上游工具 Schema。适配器按 `search_species`、`get_species_details`、`get_dataset_details` 绑定，并为常见参数名做了有限兼容（如 `speciesKey`/`key`、`datasetKey`/`key`）。部署前应以该 MCP 实际的 `tools/list` 结果核对这三个原生工具名及参数名；如不一致，只需修改 `gateway.yaml` 中的 `tool` 和 `index.mjs` 中的参数候选。
- 搜索分页、IUCN 评级独立对象、发生记录和国家统计未在本适配器中声明，因为节选没有给出可确认的接口契约。
