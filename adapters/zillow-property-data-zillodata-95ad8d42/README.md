# Zillow 房产数据适配器（ZilloData）

## 上游

- 名称：Zillow Property Data API & MCP (ZilloData)
- 仓库：`zillodata/zillow-mcp-server`
- 托管 MCP 地址：`https://api.zillodata.com/mcp`，传输方式为 Streamable HTTP。
- 已核对的工具：`get_home_by_zpid`（按 zpid 返回单套房产完整记录）、`get_home_by_address`（按街道地址返回单套房产完整记录）。
- 适配器仅绑定上述两个只读工具，不调用任何写入操作。

## 对象与地址

- 对象类型：`listing`，表示上游返回的单套房产完整记录；记录可能包含在售、已售或其他状态的房产，不等同于一定处于活跃挂牌状态。
- 按 zpid：`zillow-property-data-zillodata-95ad8d42@listing=<zpid>`
- 按地址：`zillow-property-data-zillodata-95ad8d42@listing=addr:<encodeURIComponent(街道地址)>`
- 示例：
  `zillow-property-data-zillodata-95ad8d42@listing=addr:1600%20Pennsylvania%20Ave%20NW%2C%20Washington%2C%20DC%2020500`
- 示例仅展示合法地址格式，未实测该地址是否存在对应记录。zpid 形式使用上游要求的标识符格式，不内置具体房产 ID。
- 解析地址时先按 zpid 形式或 `addr:` 前缀拆分，再调用对应工具；上游返回对象作为 `data` 原样暴露，未改写字段。上游错误会映射为 `OBJECT_INVALID_REF`、`OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `OBJECT_UPSTREAM_ERROR`。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 扩展目录。
2. 在网关中加载扩展 `zillow-property-data-zillodata-95ad8d42`，并确保两个 MCP 源均指向 `https://api.zillodata.com/mcp`。
3. 网关需能完成 ZilloData 托管 MCP 的 OAuth 授权，或复用已完成授权的会话；本适配器没有可填入的静态密钥配置。

## 凭据要求

- 托管 MCP 使用 OAuth 登录，不需要粘贴 API Key；`gateway.yaml` 因此未配置 `Authorization` 头，也未声明 `env:` 变量。
- 未授权时上游调用会失败。适配器会尽量把 401、403、OAuth、未登录类错误映射为 `OBJECT_AUTH_REQUIRED`，但具体错误文本取决于网关和上游。
- 若网关不支持对远端 MCP 完成 OAuth，本扩展只能声明对象和地址格式，实际 `resolve` 将无法成功读取。

## 未实测与范围限制

- 当前环境没有 ZilloData OAuth 授权，未对线上 MCP 做真实调用，未验证示例地址是否有返回记录，也未验证实际响应字段结构。
- 输入参数名 `zpid`、`address` 依据已提供的工具说明和单一标识符语义确定；若上游实际 Schema 不同，需要按线上工具 Schema 调整。
- 上游文档还列出 `get_home_value` 和 `find_homes`，但所给材料没有公开其完整入参 Schema，因此未实现，也没有猜测地图边界框或筛选参数。
- 未提供搜索能力：`provides` 为空，未声明 `search_engines`。按 zpid 或完整地址读取单条记录属于定位查询，不冒充列表搜索。
- 仅读取 `structuredContent`，在其缺失时读取首个文本内容并解析 JSON；若上游使用其他结果包装方式，需要调整解析逻辑。
