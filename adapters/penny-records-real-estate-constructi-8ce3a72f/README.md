# Penny Records：房地产、建筑与地点适配器

## 上游信息

- 上游 MCP：Penny Records: Real estate, construction and places（`com.pennyrecords/topic-places`）
- MCP 服务名：`com.pennyrecords/topic-places`，版本 `1.0.1`
- 远端地址：`https://api.pennyrecords.com/topics/places/mcp`
- 传输方式：Streamable HTTP
- 上游项目/文档：`https://github.com/bz18holdings/penny-records-mcp`、`https://pennyrecords.com`
- 上游数据覆盖：房价、房产交易、商业地产、许可、洪水区、天气与风暴历史等公开记录，并附带来源引用。

本适配器 ID 为 `penny-records-real-estate-constructi-8ce3a72f`，与上游服务名分离，仅作为 ASG 对象地址命名空间。

## 已实现对象

仅实现当前证据能够确认参数的业务对象：

| 对象类型 | 地址格式 | 说明 |
| --- | --- | --- |
| `place` | `penny-records-real-estate-constructi-8ce3a72f@place=<完整街道地址>` | 按地址读取地点信息，实际调用上游 `get_flood_zone` 工具。 |

示例地址：

```text
penny-records-real-estate-constructi-8ce3a72f@place=10 Ocean Ave, Milford, CT 06460
```

实现内部完成：解析 `place=<地址>`，调用 `ctx.mcp.call('penny_records_places_get_flood_zone', { address })`，读取 MCP 响应中的 `structuredContent` 或 `content[].text` JSON，并校验为对象后返回 `type: "place"`。没有把上游工具错误或错误文本当作对象数据返回。

## 凭据要求

- 上游 MCP 远端声明支持可选的 `X-API-Key` 请求头，或由支持 OAuth 的客户端登录。
- 网关绑定通过环境变量占位符传入请求头：`X-API-Key: env:PENNY_RECORDS_API_KEY`。仓库和本适配器中不包含任何实际密钥。
- 可在 `https://pennyrecords.com/account` 获取 API Key。上游说明新 Key 含免费调用额度，之后按调用计费；本适配器不假设一定存在可用免费额度。
- 未配置密钥、密钥无效、额度不足或上游拒绝授权时，适配器会尝试返回 `OBJECT_AUTH_REQUIRED` 或 `OBJECT_UPSTREAM_ERROR`。
- `gateway.yaml` 采用 `X-API-Key` 静态环境变量方式；若部署环境希望使用 OAuth 登录，需要由平台侧支持 OAuth 的 MCP 客户端能力完成，本片段未配置 OAuth 回调。

## 部署方式

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 扩展目录，并按平台要求合并 `gateway.yaml` 片段。
2. 在运行环境中设置 `PENNY_RECORDS_API_KEY` 为有效的 Penny Records API Key。
3. 网关会把 `penny_records_places_get_flood_zone` 绑定到真实上游工具 `get_flood_zone`，仅暴露给本适配器使用。
4. 本适配器未声明 `search` 能力，不提供搜索入口；只支持通过已知 `place` 地址冷启动 `resolve` 读取。

## 未实测与范围限制

- 当前交付基于所给上游说明和示例，未在真实网络环境中携带凭据调用上游，也未实测 OAuth 流程。
- 上游响应字段以 `get_flood_zone` 实际返回为准；代码按 MCP 常见的 `structuredContent` 或 `content[].text` JSON 形式解析，若真实上游返回格式不同，需要按实际 Schema 调整。
- 仅确认了 `get_flood_zone` 的名称及 `address` 参数用法。其余上游工具（如价格、天气、公司、备案、表单、警报、政府记录等）在给定材料中没有足够参数 Schema 证据，因此未猜测接口、未生成空壳对象或伪造引用。
- 地址中可能包含空格和逗号，示例保持原文；若调用方或传输层对 ref 进行了 URL 编码，当前实现不会自动解码，可能需要按部署约定调整。
- 适配器只执行只读查询，不调用任何写操作。
