# Calmlet 天气与邮箱校验适配器

适配器 ID：`io-github-abangdwie-calmlet-c0b654b0`。平台来源为 MCP Registry 的 `io.github.abangdwie/calmlet-mcp`，适配器身份使用本任务给定的独立 ID。

## 上游与地址

- 上游服务：Calmlet MCP，由 calmlet 提供，仓库为 `abangdwie/calmlet-mcp-servers`。
- 远端地址：`https://mcp.kamajaya.xyz/mcp`。
- 传输方式：Streamable HTTP，无状态；`gateway.yaml` 中三个原生工具均绑定到该远端。
- 该聚合服务宣称提供 7 类 API、共 18 个工具；本适配器仅接入材料中能确认名称的天气与邮箱校验工具。

## 对象与工具

| 对象类型 | 引用示例 | 上游工具 | 说明 |
| --- | --- | --- | --- |
| `weather` | `io-github-abangdwie-calmlet-c0b654b0@weather=59.9139,10.7522` | `weather_current` | 当前天气；经纬度范围分别为 -90 至 90、-180 至 180。 |
| `forecast` | `io-github-abangdwie-calmlet-c0b654b0@forecast=40.7128,-74.006` | `weather_forecast` | 逐小时天气预报，最多 9 天。 |
| `email` | `io-github-abangdwie-calmlet-c0b654b0@email=user@example.com` | `email_validate` | 单个邮箱地址的有效性校验。 |

`weather` 与 `forecast` 在同一经纬度下通过 `links` 相互关联；`email` 无业务关联链接。未声明搜索能力，也未调用任何写操作。

实现把 `weather=<lat>,<lon>`、`forecast=<lat>,<lon>` 转换为上游调用参数 `lat`、`lon`，把 `email=<地址>` 转换为 `email` 参数；优先读取 `structuredContent`，没有时解析文本内容中的 JSON。上游返回错误时抛出异常；检测到 x402 支付要求时使用 `OBJECT_AUTH_REQUIRED`，地址或坐标格式错误时使用 `OBJECT_INVALID_REF`。

## 部署

将 `asg-extension.json`、`index.mjs` 放入该扩展目录，并把 `gateway.yaml` 中的 `search.sources` 和 `extensions` 片段合并到网关配置。无需 npm 包或本地进程，网关通过 HTTP 直接访问远端 MCP。

三个源仅绑定原生工具，不暴露为普通搜索源，因此均设置 `adapter_only: true`，并由扩展的 `mcp_sources` 引用。

## 凭据与支付条件

上游不使用账号或 API Key，不需要设置凭据环境变量，`gateway.yaml` 中也没有 `env:` 密钥占位。但三个业务工具均为付费调用：文档标价为 `weather_current` 0.002 USDC、`weather_forecast` 0.005 USDC、`email_validate` 0.001 USDC，通过 Base 上的 x402 按次支付。

按上游 README，未付款调用会返回 `isError: true` 及支付要求，调用方需使用支持 x402 的客户端签署 USDC 授权并在重试时携带支付凭证。标准 MCP 客户端和当前网关配置不负责签名或附加动态 `X-PAYMENT`，因此即使没有传统凭据，付费对象在标准部署下也可能无法成功读取，并会表现为支付要求错误；本适配器没有绕过支付，也没有把支付要求当作业务数据。

## 未实测情况

本次仅依据所提供的 Registry 元数据和 README 编写，未联网调用 `https://mcp.kamajaya.xyz/mcp`，未执行 `tools/list`，也未完成真实付费或免费调用验证。

材料列出了独立天气与邮箱服务的工具名，并说明 Calmlet 聚合服务包含全部 7 类 API，但没有单独列出聚合服务的 18 个工具名称及完整 JSON Schema。本适配器按文档中的工具名 `weather_current`、`weather_forecast`、`email_validate` 绑定聚合端点，并按“lat/lon”和邮箱校验语义填写参数名 `lat`、`lon`、`email`。若聚合端点实际使用不同工具名或参数名，需要以真实 `tools/list` 和调用结果为准调整；响应结构也仅按 MCP 常见的 `structuredContent` 或文本 JSON 做了通用解析，未验证具体字段。
