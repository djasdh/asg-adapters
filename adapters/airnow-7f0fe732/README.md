# AirNow 单源适配器（airnow-7f0fe732）

## 上游与地址

上游是 Pipeworx 托管的 EPA AirNow MCP 服务，远程 Streamable HTTP 地址为 `https://gateway.pipeworx.io/airnow/mcp`，对应 npm 包 `@pipeworx/mcp-airnow@0.2.1`。本适配器直接连接该远程端点，只绑定其中两个原生只读工具：`current_by_zip` 和 `forecast_by_zip`。该端点还会列出 Pipeworx 的共享元工具，但本适配器不会调用它们。

## 对象与定位

- `air-quality`：最新当前空气质量。支持 `airnow-7f0fe732@air-quality=zip:10001`，也支持 `airnow-7f0fe732@air-quality=lat:40.7128,lon:-74.0060`。
- `forecast`：某区域全部已发布预报日。支持 `airnow-7f0fe732@forecast=zip:10001`。
- 搜索：`gateway.search:airnow-7f0fe732` 只从查询中提取 5 位美国 ZIP，再实时读取当前空气质量；没有 5 位 ZIP 时返回空结果。搜索结果引用格式为 `airnow-7f0fe732@air-quality=zip:<ZIP>`。
- ZIP 型当前空气质量链接到同 ZIP 的预报；预报链接回同 ZIP 的当前空气质量。经纬度查询没有推导 ZIP，因此不生成预报链接。
- 上游返回 `found=false` 时抛出 `OBJECT_NOT_FOUND`，不会把失败提示包装成对象数据；格式错误、工具错误或网络错误会直接失败。
- `observations_in_bbox` 未实现：它必须指定 UTC 起止小时，且上游按小时发布约 1 MB 文件，无法提供长期稳定、可冷启动且不需要额外时间上下文的示例引用。

## 部署与凭据

将四个文件放入 ASG 扩展目录并加载 `gateway.yaml` 片段。网关通过 `ctx.mcp.call` 调用绑定的两个远程 MCP 工具，`timeout_ms` 为 30000。上游公开说明为免登录、免 API Key；匿名调用有每日次数上限（README 写明约 50 次/天），可选环境变量 `PIPEWORX_API_KEY` 可提高上限。本片段未配置该变量或任何认证头，因此按匿名方式调用；如需提高额度，应由部署方以 `env:PIPEWORX_API_KEY` 形式注入，不得写入真实凭据。

## 未实测情况

本交付未实际请求上游，也未核验实时响应中除 `found`、`data_as_of`、`source` 和失败原因字段之外的内部结构；返回数据按原样透传，不使用未在文档中出现的字段。示例 ZIP `10001` 来自上游文档，`40.7128,-74.0060` 为纽约市坐标；预报是否存在及覆盖天数取决于上游机构实际发布。匿名调用上限、远端服务可用性、超时表现和实际响应大小均未实测。
