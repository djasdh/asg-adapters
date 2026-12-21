# Kalshi Eye 市场簿适配器

## 上游与对象

- 上游：Kalshi Eye MCP，仓库 `KalshiEye/kalshieye-mcp`，包 `kalshieye-mcp==0.2.4`。
- 远端地址：`https://kalshieye.com/mcp`。
- 适配器标识：`kalshi-eye-ba9d40e5`。
- 业务对象：`book`，表示一个可独立寻址的市场簿条目。适配器通过只读工具 `get_market` 读取该市场的条款、状态、结果和记录覆盖信息。
- 地址格式：`kalshi-eye-ba9d40e5@book=<市场 ticker>`，例如 `kalshi-eye-ba9d40e5@book=KXBTC-26DEC31-B100000`。示例仅展示 ticker 地址格式，实际 ticker 应以 Kalshi Eye 中存在的市场为准。
- 返回数据保留上游 `get_market` 的对象结构，不额外拼接或生成链接。

## 部署方式

当前配置使用上游提供的 PyPI 包，通过 `uvx --from kalshieye-mcp==0.2.4 kalshieye-mcp` 启动本地 stdio MCP 服务，并由网关绑定单个只读工具 `get_market`。运行环境需要安装 `uv`，并能在首次启动时访问 PyPI 下载固定版本。

远端 Streamable HTTP 地址确实存在，但上游说明其托管服务需要浏览器登录 Kalshi Eye 并授权，不属于可直接填入静态请求头的凭据方式，因此本配置未采用远端传输。

## 凭据要求

本地 `kalshieye-mcp` 的每个工具都需要 `KALSHIEYE_API_KEY`。请在部署环境中设置同名环境变量，网关配置只通过 `env:KALSHIEYE_API_KEY` 引用，不包含实际密钥。

没有有效密钥时，`resolve` 会将上游鉴权错误转换为 `OBJECT_AUTH_REQUIRED`；市场不存在时转换为 `OBJECT_NOT_FOUND`。

## 未实测情况

- 本次环境没有可用凭据，未实际启动上游或调用真实工具验证返回值。
- 节选材料列出了 `get_market` 的用途，但没有给出其输入 Schema；本实现按上游以市场 ticker 标识单个市场的方式，将入参名写为 `ticker`。如果上游实际字段名不同，需要在 `index.mjs` 中调整。
- 节选材料没有给出 `get_market` 的详细输出 Schema，因此清单中的对象 Schema 只声明为 `object`，数据字段以上游实际返回为准。
- 未验证具体示例 ticker 当前是否存在于上游；它只用于说明地址语法。
- 仅调用只读工具 `get_market`，没有实现下载、估算、计划查询或其他写操作，也没有声明搜索能力。
