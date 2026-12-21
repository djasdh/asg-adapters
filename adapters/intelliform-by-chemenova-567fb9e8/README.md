# IntelliForm 产品碳足迹护照适配器

## 上游
- 上游服务：IntelliForm by ChemeNova，仓库 `Cheme-Nova/intelliform-mcp`，版本 0.4.1。
- 协议端点：`https://intelliform-mcp.chemenova.workers.dev/mcp`，Streamable HTTP。
- 使用的只读工具：`generate_carbon_passport`，按 ISO 14067 思路计算摇篮到大门碳足迹（kg CO₂e/kg，拆分范围 1/2/3），并检查欧盟 CBAM 适用性。

## 地址与对象
- 对象类型：`carbon`。
- 地址格式：`intelliform-by-chemenova-567fb9e8@carbon=<URL 编码的 JSON 参数对象>`。
- 参数对象原样传给 `generate_carbon_passport`。当前示例使用文档中的 `vertical` 与 `blend`（原料名称到用量/百分比的映射），例如：
  `intelliform-by-chemenova-567fb9e8@carbon=%7B%22vertical%22%3A%22food%22%2C%22blend%22%3A%7B%22Lecithin%22%3A15%2C%22SSL%22%3A8%7D%7D`
  解码后为 `{"vertical":"food","blend":{"Lecithin":15,"SSL":8}}`。
- 每次解析都会实时调用上游计算，不保存、不引用历史结果；`blend` 必须是非空对象且用量为正数。上游返回的文本 JSON 或 `structuredContent` 会被解析为 `carbon` 对象的 `data`。
- 该对象是计算型结果，没有其他可独立寻址的关联对象，因此不返回 `links`。

## 部署与凭据
- 将 `asg-extension.json`、`index.mjs` 放入网关扩展目录，并把 `gateway.yaml` 片段合并到网关配置。
- 上游是公开远端服务，不需要登录或密钥；`gateway.yaml` 中无任何凭据占位，也未设置认证头。
- 网关通过单独绑定的 `intelliform_carbon` 源访问上游工具，扩展只通过 `ctx.mcp.call` 调用。

## 限制与未实测说明
- 上游公开层约每客户端每小时 30 次工具调用；冷启动可能接近一分钟，因此网关超时设为 180 秒。限流错误会映射为 `OBJECT_RATE_LIMITED`，其他上游错误为 `UPSTREAM_ERROR`，网络不可达为 `UPSTREAM_UNAVAILABLE`。
- 本适配器未进行线上实测。已给节选未包含 `generate_carbon_passport` 的完整入参 Schema；示例中的 `vertical`、`blend` 依据项目文档及相邻工具中的配方描述给出，适配器本身不硬编码参数名，而是原样透传地址内 JSON。若实际部署的 Schema 字段不同，应在地址中提供对应字段，必要时按线上 Schema 调整示例。
- 上游结果为模型计算输出，适合筛选与研发规划；正式配方需实验验证，碳足迹声明需第三方核验。
- 未提供搜索能力：上游没有已索引的碳足迹记录可搜索，只有按配方实时计算。
