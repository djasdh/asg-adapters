# Earth and Hound 适配器

本适配器把只读的 Earth and Hound MCP 服务映射为可独立寻址的业务对象，适配器 ID 为 `earth-and-hound-c69ce841`。它只读取公开内容，不执行任何写操作。

## 上游

- 服务名称：Earth and Hound（`app.earthandhound/earth-and-hound`）
- 远端 MCP 地址：`https://mcp.earthandhound.app/mcp`（Streamable HTTP）
- 上游代码仓库：`https://github.com/danielbilsborough/earth-and-hound-mcp`
- 官网工具包：`https://earthandhound.app/fireworks-calm-toolkit/`
- 包名与版本：`earth-and-hound-mcp@1.0.0`

上游提供三个只读工具：

- `get_pet_calm_guidelines`：按场景返回非医疗性的犬只安抚指南，场景为 `thunderstorm`、`fireworks`、`separation`、`crate_night`。
- `get_fireworks_calendar_watch`：按国家返回主要烟花日期和声学准备提前量，国家为 `US`、`UK`、`AU`。
- `get_acoustic_lab_status`：返回公开的大粒度逐小时大气与安静程度状态。

## 地址与对象

- `earth-and-hound-c69ce841@guideline=<scenario>`：读取对应场景的安抚指南。
- `earth-and-hound-c69ce841@fireworks_watch=<country>`：读取对应国家的烟花日历观察。
- `earth-and-hound-c69ce841@acoustic_status=current`：读取当前公开声学状态。

每次 `resolve` 都直接调用对应上游工具，不依赖之前的搜索、工具列表或会话。对象数据来自上游的 `structuredContent`；若上游只返回文本，则保留为 `{ "text": "..." }`，JSON 文本会解析为对象。工具错误会作为错误抛出，不会伪装成对象。

## 部署与凭据

`gateway.yaml` 为每个原生工具各绑定一个 `npx` stdio 实例，首次运行会从 npm 下载固定版本 `earth-and-hound-mcp@1.0.0`。运行环境需要 Node.js 18 或更高版本、npm 以及访问 npm 和上游服务的网络。若不想走 stdio 桥接，也可以把对应 source 的 `transport` 改为远端地址 `https://mcp.earthandhound.app/mcp`。

上游声明无需 API Key 或登录，适配器也不包含任何实际凭据或凭据占位符。

## 未实测说明

本适配器依据上游 README 和注册表信息编写，未在真实网络环境中执行验证。上游文档只明确了工具名称、用途和允许的枚举值，没有提供完整的输入 Schema；实现按文档语义使用 `scenario` 和 `country` 作为参数名，`get_acoustic_lab_status` 不传参数。若实际 MCP 输入 Schema 使用不同参数名或响应结构，需要在部署前据实调整。
