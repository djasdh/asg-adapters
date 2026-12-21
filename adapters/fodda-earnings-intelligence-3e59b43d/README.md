# Fodda Earnings Intelligence 适配器

## 上游与地址
- 适配器 ID：`fodda-earnings-intelligence-3e59b43d`
- 上游 MCP：`ai.fodda/earnings-intelligence`（Fodda Earnings Intelligence）
- 远端地址：`https://mcp.fodda.ai/earnings-intelligence`
- 传输方式：Streamable HTTP
- 上游版本依据：`1.46.164`

## 提供的对象
- `company=<股票代码>`：调用上游 `get_company_earnings`，返回公司维度的财报电话会数据。
- `earnings=<公司或问题>`：调用上游 `get_earnings_intelligence`，返回管理层评论、业绩指引与问答情报。
- `trend=<主题词>`：调用上游 `get_validated_trends`，返回经校验的财报趋势数据。

地址中的中文或空格需进行 URL 编码；解析时会解码后传给上游。三个对象均只读，不调用任何写操作。

## 凭据与部署
- 该远端强制要求 `Authorization` 请求头，格式为 `Bearer sk_live_...`。
- 部署时设置环境变量 `FODDA_API_KEY`，值必须是完整的 `Bearer <Fodda API Key>`，不能只填裸密钥。
- 将 `gateway.yaml` 合并到网关配置，并确保三个 `fodda_*` 源与 `fodda-earnings-intelligence-3e59b43d` 扩展键保持唯一。
- 网关通过 `ctx.mcp.call` 访问上述三个上游原生工具，未添加其他依赖。

## 未实测与限制
- 本次未连接真实 Fodda 服务进行端到端调用；当前环境没有可用 API Key。
- 上游没有无需凭据即可读取的公开示例，因此所有示例地址均需有效凭据才能成功解析。
- 节选未提供三个上游工具的完整输入 Schema；实现依据工具名称与文档描述使用 `company`、`query` 参数，若上游实际字段名不同需据实调整。
- 未确认上游返回中是否存在可稳定引用的趋势或财报记录 ID，因此未生成对象间 `links`，也未提供搜索入口（`provides` 为空）。
- 鉴权失败会返回 `OBJECT_AUTH_REQUIRED`，未找到对应数据会返回 `OBJECT_NOT_FOUND`，地址格式错误返回 `OBJECT_INVALID_REF`。
