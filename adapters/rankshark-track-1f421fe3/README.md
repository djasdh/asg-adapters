# RankShark Track 适配器

## 上游与地址

- 上游：RankShark Track，仓库 `ranksharkio/track-mcp`，版本 `1.0.0`。
- MCP 地址：`https://panel.rankshark.io/mcp/track`。
- 传输：Streamable HTTP。
- 产品定位：面向 Google Maps、Bing 和 AI 可见性的本地排名跟踪；不是音乐曲目、货运或通用地图服务。

## 凭据要求

- 上游是托管服务，需要登录授权或 API key，没有匿名公开读取能力。
- 网关使用请求头 `Authorization`，值来自环境变量 `RANKSHARK_TRACK_AUTHORIZATION`。请把完整值设为 `Bearer <Track 密钥>`，密钥通常以 `rstk_` 开头。
- 不要把实际密钥写入仓库、`gateway.yaml` 或本说明。
- 只读连接需要能调用 `track_list_campaigns` 和 `track_list_clients`。文档说明 Track Starter 起提供只读访问，Track Pro 提供完整访问；具体权限以实际密钥为准。
- OAuth 登录适合交互式客户端；无人值守网关需要配置 API key。

## 部署

将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 片段放入网关配置，并为两个原生工具分别配置同一个 RankShark 远端地址。适配器只绑定并调用两个只读列表工具：`track_list_campaigns`、`track_list_clients`。没有绑定或调用创建、更新、删除、运行扫描等写操作。

## 对象与搜索

- `campaign=<id>`：工作区中的排名活动，通过 `track_list_campaigns` 读取对应记录。
- `client=<id>`：工作区中的客户业务，通过 `track_list_clients` 读取对应记录。
- 搜索入口 `gateway.search:rankshark-track-1f421fe3` 读取上述两个列表，在适配器内按查询词过滤记录，并返回 `campaign` 或 `client` 引用。它是列表上的客户端过滤，不是上游原生全文搜索。
- 没有实现音乐曲目、通用地图或货运对象，因为上游文档和工具列表中没有这些业务数据。

## 地址与示例说明

引用格式为 `rankshark-track-1f421fe3@campaign=<id>` 和 `rankshark-track-1f421fe3@client=<id>`。清单中的数字示例只用于展示地址格式，不代表上游真实存在的记录；实际 ID 应来自上游返回记录或搜索结果。

## 未实测与限制

- 当前没有 RankShark Track 凭据，未对线上接口做实测，也没有验证真实响应字段和 ID 字段名。
- 列表记录数组和 ID 字段的解析依据常见响应结构保守实现，并保留原始记录；如果上游返回不同字段，适配器会明确报错而不会伪造数据。
- 未实现分页，因为现有材料没有说明列表工具的分页协议。
- 没有使用 `track_get_campaign`、`track_list_scans`、`track_get_scan` 等工具，因为材料未给出其完整输入 Schema，无法可靠传参。
- 搜索只覆盖当前两个列表工具返回的活动和客户；权限不足或上游错误会返回 `{ok:false,error:{kind:"api"}}`，对象读取失败会抛出错误。
