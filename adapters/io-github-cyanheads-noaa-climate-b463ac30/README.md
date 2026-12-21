# NOAA 气候数据适配器

## 上游与地址

- 上游项目：`cyanheads/noaa-climate-mcp-server`（注册表快照 revision `62317174a5b23ece58ee54ca834e9f91963970f8`）。
- 上游包：`@cyanheads/noaa-climate-mcp-server`，注册表标注 `0.10.0`，仓库内 `package.json` 标注 `0.10.1`。
- 本适配器使用的上游地址：`https://noaa-climate.caseyjhand.com/mcp`，Streamable HTTP，文档标注为 Public Hosted Server。
- 只读工具：数据集列表、站点详情、每日摘要、风暴事件检索、十亿美元级灾害档案。未绑定 `dataframe_drop` 等写操作，也未绑定依赖临时画布 `canvas_id` 的数据框工具。

## 部署

`gateway.yaml` 中每个上游工具各绑定一个 `mcp` 实例，全部使用远端 Streamable HTTP，并标记 `adapter_only: true`；`extensions.io-github-cyanheads-noaa-climate-b463ac30.mcp_sources` 列出这五个实例。

若改为本地 stdio 部署，可使用：

```yaml
transport:
  type: stdio
  command: npx
  args: ["-y", "@cyanheads/noaa-climate-mcp-server@0.10.0"]
  env:
    NOAA_CDO_TOKEN: "env:NOAA_CDO_TOKEN"
```

不要在 `gateway.yaml` 中写入凭据明文；远端模式不需要在网关侧填写令牌。

## 可寻址对象

- `dataset=<数据集ID>`：通过 `noaa_climate_list_datasets` 定位数据集；CDO 工具通常需要 NOAA CDO 令牌。
- `station=<CDO站点ID>`：通过 `noaa_climate_get_station` 读取站点元数据；通常需要令牌。
- `observation=<站点ID>|<起始日>|<结束日>`：调用 `noaa_climate_get_daily_summaries`，文档声明无需令牌；自动跟随 `nextOffset`，最多读取 5 页，超出时标记 `truncated`，并把观测行内嵌在 `rows` 中。
- `storm=<年份>-<序号>`：调用 `noaa_climate_search_storm_events`，需要年份，文档声明无需令牌；序号为该年份返回列表中的位置。
- `disaster=<序号>`：调用 `noaa_climate_get_billion_dollar_disasters`，文档声明无需令牌；序号为档案列表中的位置。
- `collection=datasets`、`collection=disasters`、`collection=storms:<年份>`：返回对应集合的引用记录。

无需令牌的实际示例：`io-github-cyanheads-noaa-climate-b463ac30@observation=GHCND:USW00094728|2024-01-01|2024-01-07`、`io-github-cyanheads-noaa-climate-b463ac30@storm=2023-0`、`io-github-cyanheads-noaa-climate-b463ac30@disaster=0`。公开托管端是否已配置 CDO 令牌未知；若返回令牌或权限错误，适配器抛出 `OBJECT_AUTH_REQUIRED`。

## 搜索

搜索入口为 `gateway.search:io-github-cyanheads-noaa-climate-b463ac30`，检索范围为数据集、灾害档案以及查询中带年份时的该年风暴事件。查询词按空格和标点拆分后进行不区分大小写的包含匹配；风暴检索会去掉作为年份的数字词。多个来源中只要有一个成功即返回结果，全部失败时返回 `ok: false`。

## 凭据要求

- 无需凭据：`noaa_climate_get_daily_summaries`、`noaa_climate_search_storm_events`、`noaa_climate_get_billion_dollar_disasters`（以上为上游文档声明）。
- 通常需要 `NOAA_CDO_TOKEN`：`noaa_climate_list_datasets`、`noaa_climate_get_station` 等 CDO 接口工具。使用远端托管服务时，凭据由托管端持有；使用 stdio 时通过环境变量注入，申请地址见上游文档 `https://www.ncdc.noaa.gov/cdo-web/token`。
- 本文件不包含任何实际凭据。

## 未实测情况

- 未联网实测公开托管端是否可达、是否配置 CDO 令牌，以及各工具的实际 JSON 字段名。
- 响应解析采用容错方式：优先 `structuredContent`，否则解析文本内容，再在常见键或嵌套对象中查找对象数组；若上游字段结构变化，可能出现找不到记录或空数组。
- 每日摘要分页依据 `nextOffset`，最多 5 页；未验证上游是否接受 `offset` 参数。
- 风暴与灾害没有稳定业务主键，使用列表顺序作为地址；上游排序或档案更新后序号可能指向不同记录。风暴序号仅基于该年份工具当前返回的列表。
- 搜索为适配器侧对已返回行的过滤，不是上游全文检索；年份范围限制为 1950–2100，灾害档案的已知覆盖为 1980–2024。
