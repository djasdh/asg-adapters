# Terminal Tax 适配器

- 适配器 ID：`terminal-tax-8c0645a2`
- 上游：Terminal Tax，仓库 `terminaltax/terminal-tax-mcp-server`
- 证据版本：MCP 服务版本 `0.366.0`，仓库修订 `e197d45acfebfe57bdb49be7dba588e08ba4316b`
- 上游地址：`https://mcp.terminal.tax/v1/hosted-mcp`
- 传输方式：托管的 Streamable HTTP MCP，使用 JSON-RPC 2.0 POST；请求头为 `Content-Type: application/json` 和 `Accept: application/json, text/event-stream`
- 凭据要求：给定文档说明该托管端点不需要 Authorization 请求头、账号、API key 或 OAuth。本适配器未配置任何密钥，也不包含实际凭据。

## 部署

`gateway.yaml` 使用远程 HTTP 传输直接连接上游地址，无需安装本地 npm 包或启动子进程。当前仅为只读工具 `get_packet_schema` 登记了适配器专用绑定；该绑定不会作为普通网关工具直接暴露。

## 能力边界

本适配器不声明业务对象，也不声明搜索能力。

给定文档只列出三个工具：

- `create_filing_session`：创建空的申报会话。它会产生需要后续使用的会话状态和句柄，属于会改变上游会话状态的操作，因此未调用、未绑定。
- `get_packet_schema`：只读查询报文 Schema，但必须传入由创建会话步骤返回的 `continuationHandle`，并且概要查询、分节查询和模板查询还依赖相应参数。没有该句柄就无法冷启动读取；仅凭公开地址无法构造一个稳定、可独立寻址的申报对象。
- `continue_filing_session`：校验并提交完整报文，随后生成供个人审阅和签署的 `filingSessionUrl`。它依赖会话句柄和完整报文，会推进申报流程，因此不属于只读操作，也未暴露。

因此，上游注册信息中的 `file`、`review`、`filing` 在本适配器中没有被伪装成可读对象：文档没有提供按文件 ID 读取、按审阅地址读取或按申报 ID 读取的只读接口。将错误响应或随机会话句柄包装成对象会违反契约。入口模块只保留对无效对象地址的明确报错，不返回空数据或伪造引用。

## 未实测情况

本适配器仅依据任务提供的仓库说明和注册信息编写，未实际请求上游端点，也未验证工具实时返回结构、句柄格式与有效期、报文 Schema 各分节请求参数、网络白名单行为或上游版本变化。给定文档提示，在部分云端环境中可能需要将 `mcp.terminal.tax` 与 `terminal.tax` 加入网络允许列表；该条件尚未实测。
