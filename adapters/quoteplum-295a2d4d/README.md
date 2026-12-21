# Quoteplum 适配器

适配器标识为 `quoteplum-295a2d4d`，平台标识 `com.quoteplum/quoteplum` 与其分开。

## 上游与地址

- 上游：Quoteplum，公开仓库为 `averixforge/quoteplum`，固定版本为 `1.0.0`。
- MCP 地址：`https://api.quoteplum.com/mcp`，传输方式为 Streamable HTTP。
- 文档入口：`https://quoteplum.com/docs/mcp-server`。

## 凭据要求

上游要求 Pro 或 Agency 套餐的 MCP 密钥，密钥以 `qp_mcp_` 开头，在 `https://app.quoteplum.com` 的 Settings 中创建，并且只显示一次。

网关配置只引用环境变量 `QUOTEPLUM_AUTHORIZATION`，不包含实际密钥。该变量需要保存完整的 Authorization 请求头值，格式为 `Bearer qp_mcp_...`。未配置、密钥无效或套餐权限不足时，适配器会返回 `OBJECT_AUTH_REQUIRED` 或其他上游错误。免费套餐不能使用这些对象。

## 部署

将 `index.mjs`、`asg-extension.json` 和 `gateway.yaml` 中的 `extensions.quoteplum-295a2d4d` 片段交给 ASG 网关加载。`quoteplum_get_agency` 与 `quoteplum_get_price` 分别绑定上游工具 `get_agency` 和 `get_price`，都只用于适配器解析对象，不直接暴露给终端模型。网关进程需要能够访问上述 HTTPS 地址，并已设置 `QUOTEPLUM_AUTHORIZATION`。

## 对象与调用链

- `quoteplum-295a2d4d@agency=me`：以空参数调用 `get_agency`，读取当前密钥所属机构。`agency=<id>` 形式会以 `agency_id` 参数请求指定机构，其中 `id` 应来自上游实际返回值，不能自行构造。
- `quoteplum-295a2d4d@price=pro`：支持官方文档列出的 `free`、`pro`、`agency`，以 `plan` 参数调用 `get_price`。如果上游返回价格列表，适配器按 `id`、`plan`、`code`、`name` 或 `slug` 匹配；未命中时返回 `OBJECT_NOT_FOUND`。
- 若机构对象包含可识别的 `plan` 字段且其值为上述计划之一，会在 `links.plan` 中给出对应价格引用；其他字段保留上游原样。

没有声明搜索能力或 `provides:["search"]`，因为现有材料没有给出可验证的搜索工具或查询参数。

## 未实测说明

现有材料只有服务注册信息、项目说明和套餐文档，没有提供真实凭据，也没有包含 `get_agency`、`get_price` 的上游输入输出 Schema。因此该适配器未对线上 MCP 做实测；工具名、`agency_id` 和 `plan` 参数以及响应包装按最小合理形式实现。接入真实环境前，应使用 Pro 或 Agency 密钥验证两个工具的实际名称、参数和返回结构；若上游不同，应以实测 Schema 调整 `gateway.yaml` 中的 `tool` 和 `index.mjs` 中的调参逻辑。错误响应按文本中的鉴权关键词区分为 `OBJECT_AUTH_REQUIRED`，其余作为 `UPSTREAM_ERROR` 抛出。
