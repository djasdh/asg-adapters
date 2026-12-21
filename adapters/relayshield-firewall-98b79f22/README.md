# RelayShield Firewall 适配器（relayshield-firewall-98b79f22）

## 上游与地址
- 上游服务：RelayShield Firewall（仓库 relayshield/relayshield-firewall，注册名 io.github.relayshield/relayshield-firewall），提供对 MCP 服务器、链接、钱包地址和邮箱的免费威胁情报筛查。
- 远端地址：`https://relayshieldadmin-relayshield-free-mcp.hf.space/mcp`，传输方式为 Streamable HTTP。
- 适配器仅做只读筛查，不调用任何写入、隔离或审批类操作。上游最佳结论是 `unknown`（未发现标记不等于安全），适配器如实透传判定，不会改写成“安全”。

## 业务对象与地址
- 对象类型 `screen`：一次针对具体目标的筛查结果，包含 `kind`、`target`、`verdict`、`flagged`、`flags`，以及上游返回时的 `signals`、`note`。
- 地址格式：`relayshield-firewall-98b79f22@screen=<kind>:<target>`，`kind` 取值 `url`、`email`、`wallet`、`mcp-server`。
- 示例（均无需凭据）：
  - `relayshield-firewall-98b79f22@screen=url:https://www.google.com`
  - `relayshield-firewall-98b79f22@screen=email:someone@example.com`
  - `relayshield-firewall-98b79f22@screen=wallet:0x742d35Cc6634C0532925a3b844Bc454e4438f44e`
  - `relayshield-firewall-98b79f22@screen=mcp-server:https://example-mcp-server.com/mcp`
- 已知 ref 可直接冷启动调用，不依赖 search、工具列表或会话。

## 搜索能力
- 提供搜索入口 `gateway.search:relayshield-firewall-98b79f22`，从自然语言查询中提取 URL、邮箱或 0x 钱包地址，若同时提到 MCP 则将 URL 视为 MCP 服务器；调用上游后返回单行判定摘要及对应 `screen` 引用。未识别到目标时返回 `invalid_input` 错误。

## 部署
- 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展目录。网关按 `gateway.yaml` 将源 `relayshield_screen` 绑定到远端 MCP 端点，并映射到适配器 `relayshield-firewall-98b79f22`。
- 无需本地安装或 npm 包，也不添加任何依赖。

## 凭据要求
- 官方注册信息与 README 均声明免费筛查层无需账号和 API 密钥，因此网关配置未设置鉴权头，也不包含任何实际凭据。README 中提到的托管租户/演示代理令牌不属于本适配器的免费筛查路径。若上游未来调整访问策略，按网关约定用 `env:变量名` 占位注入请求头即可。

## 未实测情况与已知限制
- 本适配器依据公开注册元数据与仓库 README 编写，未对线上端点做真实调用验证；示例仅保证地址格式可解析，不保证上游当下可达或返回时间。
- 远端工具名 `screen_target` 及参数 `{target, type}` 取自 README 中的 `target`/`type`（如 `--type mcp-server`）约定推断；若线上工具名或参数名不同，需同步调整 `gateway.yaml` 的 `tool` 与 `index.mjs` 中的调用参数。
- 返回解析兼容结构化内容、JSON 文本以及 README 展示的 `[VERDICT]`/`Signals:`/`Note:` 文本格式；若上游字段命名变化，需调整 `normalize` 与 `parseText`。
- 端点托管于第三方 Hugging Face Space，可用性、限流与内容更新不受本适配器控制。
