# Criora 气候风险适配器

- **适配器 ID：** `criora-climate-risk-74b34495`
- **上游服务：** Criora climate risk，MCP 注册名 `com.criora/criora`，版本 `2.4.0`
- **上游仓库：** `https://github.com/thothbot/criora-mcp`，修订 `9bb70bbcfcebf292a24b46861585f0760276a307`
- **上游地址：** `https://criora.com/mcp`
- **传输方式：** Streamable HTTP，远端托管，无需本地安装
- **凭据要求：** 上游文档声明无需账号或 API Key。网关配置未包含任何实际凭据；如后续接入需鉴权，应在 `gateway.yaml` 的头信息中使用 `env:变量名` 占位，不应写入真实密钥。

## 对象与地址

- `criora-climate-risk-74b34495@place=<地点名>`：调用 `assess_place`，返回该地点的综合气候与灾害风险概况。
- `criora-climate-risk-74b34495@climate=<地点名>`：调用 `get_forecast`，返回该地点的天气预报与气候风险。

地点名由上游按自身能力解析，适配器只负责解析地址、调用对应的只读工具并校验返回结构。建议在引用中使用可明确定位的地点名，例如 `Tokyo`、`Paris` 或 `New York`。两个工具均为只读调用；适配器不调用任何写操作。

## 部署

将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 片段纳入 ASG 网关。`gateway.yaml` 中每个被使用的上游工具分别声明为一个 MCP 源，并交由扩展 `criora-climate-risk-74b34495` 使用。该文件只是网关配置片段，部署时需合并到已有网关配置的对应节点下。

## 实现边界与未实测说明

- 当前仅提供 `place` 和 `climate` 两类对象，未声明目录中的 `map`：已知材料没有提供可独立查询地图的稳定工具、参数或返回 Schema，因此不返回无法验证的地图对象。
- 未提供搜索入口：上游已知工具是地点评估和预报读取，没有可确认的通用搜索接口，因此不声明 `provides: ["search"]`。
- 工具名 `assess_place`、`get_forecast` 以及“按地点名调用”的依据来自上游 README；但材料未包含完整输入 Schema。实现按地点名参数 `place` 调用 `get_forecast`，并按 `places: [{ place }]` 调用 `assess_place`。**该适配器未在真实 Criora 服务上实测**，上线前应对照上游 `tools/list` 的完整 Schema 校验这两个字段名及 `assess_place` 的条目字段；如上游字段不同，只需调整 `index.mjs` 中这两处调用参数。
- 返回数据直接采用上游 `structuredContent`，或解析上游文本内容中的 JSON；适配器不补造字段，也不生成上游未返回的关联链接。上游错误会转为异常，其中未找到地点、需要鉴权会分别映射为 `OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`。
