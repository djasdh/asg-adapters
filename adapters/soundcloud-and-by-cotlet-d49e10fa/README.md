# SoundCloud 数据洞察适配器

- 适配器 ID：`soundcloud-and-by-cotlet-d49e10fa`
- 上游：`cotletdev/soundcloud-api-mcp-server`（SoundCloud MCP Server and API by Cotlet）
- 对象：`api`，地址 `soundcloud-and-by-cotlet-d49e10fa@api=DAYS_7`
- 能力：调用上游 `get_insights`，返回当前 SoundCloud 账号近 7 天的数据洞察。

## 部署

使用所附 `gateway.yaml` 将原生工具 `get_insights` 绑定为 MCP 源 `soundcloud_cotlet_insights`，再由扩展 `soundcloud-and-by-cotlet-d49e10fa` 引用。网关通过 HTTP 连接：

`https://cotlet.dev/mcp/v1/soundcloud`

## 凭据

该端点要求 Cotlet API 密钥，并以 Bearer 形式放在 `Authorization` 请求头中。部署前设置环境变量 `COTLET_API_KEY`，其值为完整的请求头值，例如 `Bearer <你的 Cotlet API 密钥>`。不要将实际凭据写入仓库。密钥可在 cotlet.dev 的 API keys 页面获取。

上游另有一个 `/mcp/v1/soundcloud/connect` 地址，但材料未说明其无凭据读取能力或工具 Schema，本适配器未使用。

## 范围与限制

- 只实现材料中可查证的 `get_insights` 调用。
- 材料仅给出 `window=DAYS_7` 示例，未列出其他窗口枚举，因此只接受 `DAYS_7`。
- 材料没有提供评论、曲目、反应等其他工具的准确名称和参数 Schema，未猜测或暴露这些对象。
- 未提供可验证的搜索能力，因此未声明搜索提供者。
- 这是账号私有数据，不是公开动态数据；需要有效的 Cotlet 凭据才能读取。

## 未实测说明

未在本次编写环境中连接 Cotlet 或 SoundCloud，也未使用真实凭据验证响应。实现依据是材料中记载的端点、鉴权要求以及 `get_insights window=DAYS_7` 调用示例。上游未给出响应字段 Schema，因此对象仅校验返回值为非数组对象，具体字段以实际响应为准；若上游工具名、参数或错误格式与材料不一致，需要按真实响应调整。
