# ONV 交易记录适配器

适配器 ID：`codes-onv-onv-8cc5a489`

## 上游

- 上游服务：`codes.onv/onv-mcp`（ONV 平台 MCP Server，仓库 `sftgroup/onv-mcp`）。
- 生产地址：`https://onv.codes/mcp`，使用 Streamable HTTP。
- 平台说明：<https://onv.codes/mcp-setup>，接口文档：<https://onv.codes/docs/mcp>。
- 上游工具清单由平台在运行时动态发现；本适配器只读，不调用任何写工具。

## 对象与地址

- `transaction`：账户交易历史，唯一地址为 `codes-onv-onv-8cc5a489@transaction=history`。
- 该地址调用上游 `platform_trade_history`，并把返回数据原样放入 `data`；不猜测、不改写记录字段，也不在本地构造交易 ID 或翻页引用。
- 如果上游默认只返回一页，适配器展示的就是该页内容；由于材料未给出请求参数和分页结构，适配器不提供筛选、单笔查询或翻页。

## 部署与凭据

`gateway.yaml` 将上游工具绑定为 `codes_onv_trade_history`，通过远程 MCP 地址访问，并以 `X-Api-Key: env:ONV_API_KEY` 传递平台 API Key。`trade_history` 属于 L1 用户读工具，需要有效的 `ah_` 平台 API Key 或 `ahk_` Agent API Key；未提供、无效或权限不足时，上游返回鉴权错误，适配器转换为 `OBJECT_AUTH_REQUIRED`。不要在仓库中写入真实密钥。

当前没有提供无需凭据即可读取的 `transaction` 示例；匿名只能访问上游的公开工具。

## 未实测与限制

- 未在真实 ONV 账户上联调。材料只给出工具清单和分层，没有给出 `platform_trade_history` 的完整入参、出参 Schema；本实现按无参数读取处理，若上游要求必填参数会返回上游错误。
- 工具名前缀依据 README 中 `platform_market_quote`、`platform_list_agents` 等命名示例推断；若线上实际注册名不同，需要同步修改 `gateway.yaml` 的 `tool` 与 `index.mjs` 中的 `UPSTREAM_TOOL`。
- 响应优先读取 `structuredContent`，否则解析文本内容；文本不是 JSON 时以 `{ text }` 返回。
- 不提供搜索能力，不声明 `provides: ["search"]`。
