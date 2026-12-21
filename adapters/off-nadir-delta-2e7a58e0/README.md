# Off-Nadir Delta 卫星过境预测适配器

## 上游与地址

- 上游：Off-Nadir Delta（`com.offnadir-delta/mcp`，仓库 `Off-Nadir-Lab/offnadir-delta-mcp`）。
- 托管 MCP 端点：`https://offnadir-delta.com/api/v1/mcp`（Streamable HTTP，支持 Bearer API key 或 OAuth 2.1）。
- 本地代理包：`offnadir-delta-mcp@6.12.0`，通过 stdio 运行，将 `tools/call` 转发至托管端点，并自动添加 `Authorization: Bearer <key>`。
- 适配器 ID：`off-nadir-delta-2e7a58e0`。

## 提供的对象

仅提供 `satellite` 类型：某个卫星家族在指定经纬度地点的过境/可成像机会预测，数据来自上游工具 `predict_satellite_passes`（文档描述为“WHEN a place can next be imaged and by WHAT: 15 free-systematic and taskable families”）。

地址格式：

```
off-nadir-delta-2e7a58e0@satellite=<family>@<lat>,<lon>
```

示例：

- `off-nadir-delta-2e7a58e0@satellite=sentinel-1-grd@35.6762,139.6503`
- `off-nadir-delta-2e7a58e0@satellite=sentinel-2-l2a@51.5074,-0.1278`

`family` 为小写字母、数字、连字符组成的卫星家族标识（文档中出现过 `sentinel-1-grd`、`sentinel-2-l2a`、`nisar`、`alos-2` 等名称）。经纬度需在有效范围内。解析失败抛出 `OBJECT_INVALID_REF`。

## 部署与凭据

- 网关配置为 stdio：`npx -y offnadir-delta-mcp@6.12.0`，需要环境变量 `OFFNADIR_DELTA_API_KEY`（在 `https://offnadir-delta.com/account/api` 自助申请，值形如 `ond_...`）。网关配置中仅使用 `env:OFFNADIR_DELTA_API_KEY` 占位，不包含真实密钥。
- 未使用远端 HTTP 直连，因为适配器契约的 header 占位无法自动拼接 `Bearer ` 前缀；npm 代理会代为拼接。
- 所有 `tools/call` 都需要 API key 或 OAuth 授权；虽然部分工具“免费”（按 token 计费为 0），但免费不等于无需凭据。未提供无凭据可成功读取的示例。缺少或无效凭据时，适配器返回 `OBJECT_AUTH_REQUIRED`。
- 仅绑定了只读工具 `predict_satellite_passes`，不调用任何写操作；不依赖之前的 search、工具列表或会话。

## 未实测与推断说明

- 编写时没有可用 API 凭据，未对真实上游执行过 `tools/call`，示例地址未经在线验证。
- 上游 README 节选未包含 `predict_satellite_passes` 的入参 Schema。实现按工具描述推断入参字段为 `latitude`、`longitude`、`satellite`；若上游实际字段名不同，需要按完整工具 Schema 调整。响应解析同时兼容 `structuredContent` 与文本 JSON，数组响应包装为 `{ passes: [...] }`，对象响应原样返回。
- 未实现搜索能力（`provides` 为空），也未实现其他对象或写操作。
