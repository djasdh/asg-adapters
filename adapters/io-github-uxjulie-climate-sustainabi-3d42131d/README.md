# ClimateUX 网站气候足迹审计适配器

## 上游
- 名称：`io.github.uxjulie-climate/sustainability-auditor`
- 仓库：`https://github.com/uxjulie-climate/sustainability-auditor`
- MCP 地址：`https://mcp.climateux.net/mcp`
- 传输方式：Streamable HTTP
- 认证：需要 `X-API-Key` 请求头；API Key 可在 `https://api.climateux.net/api/v1/keys/register` 申请（该地址来自上游服务器元数据）。

## 对象
- `climate`：按网站 URL 读取气候影响审计结果，覆盖每页 CO₂、A–F 等级、绿色托管检查与建议。
- `carbon`：按网站 URL 读取同一审计中的碳足迹业务对象。

引用格式：
- `io-github-uxjulie-climate-sustainabi-3d42131d@climate=https://example.com`
- `io-github-uxjulie-climate-sustainabi-3d42131d@carbon=https://example.com`

只支持 `http` 与 `https` 网站 URL。两类对象都通过同一个只读审计工具获取数据，`carbon` 可视为碳足迹业务视图；当前直接返回上游审计对象，未在适配器内重新解释字段。

## 部署
1. 将 `index.mjs`、`asg-extension.json` 放入适配器目录。
2. 合并 `gateway.yaml` 中的 `search.sources` 与 `extensions` 配置，并保持扩展键与适配器 ID 一致。
3. 为网关进程注入环境变量 `CLIMATEUX_API_KEY`，其值为有效的 ClimateUX API Key。
4. 运行环境需能访问 `https://mcp.climateux.net/mcp`。

未提供公开免凭据访问；缺少或无效凭据时读取失败并返回认证类错误。

## 说明与未实测情况
- 本次输入只包含上游服务器元数据，没有 `tools/list` 或完整工具 Schema；适配器按上游描述“Website carbon footprint auditor”使用只读工具 `audit_website` 及 `url` 参数，部署前应以实际上游工具清单核对工具名和入参名。
- 编写环境没有 API Key，未连接真实上游，未验证实际审计响应字段、错误文本和限流行为。
- 没有证据表明上游提供可搜索的公开对象列表，因此未声明搜索能力。
- 所有请求均为只读审计；未实现任何写操作。
