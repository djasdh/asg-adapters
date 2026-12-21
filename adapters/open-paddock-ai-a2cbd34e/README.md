# Open Paddock.ai 适配器

- 适配器 ID：`open-paddock-ai-a2cbd34e`
- 上游：`ai.openpaddock/mcp`，Open Paddock.ai，版本 0.2.0
- 上游地址：`https://mcp.openpaddock.ai/mcp`
- 传输：Streamable HTTP MCP
- 仓库：`runs-on-bluebird/openpaddock-mcp`
- 官网与文档：https://openpaddock.ai/docs
- 部署方式：`gateway.yaml` 直接绑定远端 HTTP 地址，不需要本地包或启动进程。
- 凭据要求：公开上游声明零认证，`gateway.yaml` 未配置任何请求头或密钥占位符。若上游后续改为需要认证，需在网关侧增加 `env:NAME` 形式的请求头配置，不要把实际凭据写入文件。

## 支持的对象

- `open-paddock-ai-a2cbd34e@venue=<场地ID或slug>`：调用 `get_venue` 获取完整场地档案，包含别名、位置、机场、无线电频率和赛道布局。
- `open-paddock-ai-a2cbd34e@music-track=<场地ID或slug>/<布局ID、slug或名称>`：先读取该场地档案，再在其中定位单个赛道布局。布局标识不区分大小写，并兼容名称转 slug 的写法。
- `open-paddock-ai-a2cbd34e@route=<场地1>,<场地2>[,<场地3>...]`：调用 `compare_venues` 并启用 `optimize_route`，支持 2 至 8 个场地。

所有引用都可以冷启动直接 `resolve`，不依赖先执行搜索。赛道布局不是独立顶层资源，其地址必须携带所属场地。搜索只覆盖场地，不直接返回赛道布局或路线。

## 搜索

入口导出 `engine`，搜索词交给 `search_venues`，结果映射为 `venue` 引用。适配器会读取 `structuredContent`，缺失时尝试解析文本 JSON，并从常见结果字段中提取场地列表；无法取得可用引用的条目会被跳过。

## 只读范围

只绑定并调用只读查询工具：`search_venues`、`get_venue`、`search_track_layouts`、`get_track_geometry`、`get_track_radio_frequencies`、`check_circuit_overlap`、`compare_venues`、`resolve_venue_names`、`get_directory_stats`。未绑定或调用 `report_venue_issue`、`submit_feedback` 等写操作。

## 未实测与注意事项

- 本次编写环境未联网，所有上游调用均未实测。
- 提供的材料只有工具名称与说明，没有完整输入、输出 JSON Schema。实现按说明中出现的参数语义使用 `query`、`venue_id`、`venue_ids`、`optimize_route`，并对响应结构做了容错解析；上线前应使用真实上游核对参数名、场地 slug、示例中的布局标识以及结果字段。
- 示例 `road-america`、`full-course`、`laguna-seca` 是格式示例，不保证当前数据集中存在同名字段；实际可用标识应以搜索或 `resolve_venue_names` 的返回为准。
- `get_venue` 被假定接受场地 ID 或 slug；如果上游实际仅接受其中一种，需要在写入引用前统一转换。
- 搜索结果的 `text` 只拼接上游返回的名称、城市、州/地区、国家和类别，不生成上游未返回的信息。
