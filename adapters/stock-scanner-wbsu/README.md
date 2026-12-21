# stock-scanner-wbsu

## 上游

- 仓库：`wbsu2003/stock-scanner-mcp`
- 修订：`8ffcdfb1f50fc2b74e6cc185fa1ed9bf7143aa85`
- 上游名称：股票数据 / 股票分析 MCP 服务
- 上游形态：基于 FastAPI 与 FastApiMCP 的自托管 Python 服务，不是可直接通过 npm 启动的包。

## 提供的能力

本适配器只提供 `price` 对象，映射上游 MCP 工具 `get_stock_price`。

地址格式：

```text
stock-scanner-wbsu@price=<market>:<code>
```

- `market`：`A`、`HK`、`US`、`ETF`、`LOF`，大小写不敏感，适配器会转为大写。
- `code`：股票或基金代码，允许字母、数字、点、下划线和连字符，适配器会转为大写。
- 示例：`stock-scanner-wbsu@price=A:600795`、`stock-scanner-wbsu@price=HK:00700`、`stock-scanner-wbsu@price=US:AAPL`。

调用时，适配器把地址拆成 `market_type` 与 `stock_code`，调用上游 `get_stock_price`。该对象不提供证券代码搜索或名称到代码的转换，调用方需要直接给出可用的市场与代码。上游没有在本材料中给出价格响应的完整字段定义，因此 `data` 保留上游返回的 JSON 对象，仅校验其确实为对象且不包含错误状态。

## 部署上游

材料没有提供公开托管地址，需要自行部署：

```bash
git clone https://github.com/wbsu2003/stock-scanner-mcp.git
cd stock-scanner-mcp
git checkout 8ffcdfb1f50fc2b74e6cc185fa1ed9bf7143aa85
pip install -r requirements.txt
cp .env.example .env
python main.py
```

上游默认监听 `http://localhost:8000`，健康检查为 `GET /health`，MCP 端点为 `/mcp`。也可以按上游 README 使用 Docker 构建和运行。若网关与上游不在同一主机或网络命名空间，需要把 `gateway.yaml` 中的 `http://127.0.0.1:8000/mcp` 改成网关实际可访问的地址。

`gateway.yaml` 将 `stock_scanner_wbsu_price` 绑定到上游的 `get_stock_price` 工具，传输方式为 HTTP。网关侧超时为 30 秒。

## 凭据要求

- 上游价格数据依赖 `akshare`，文档没有说明 `get_stock_price` 需要登录或 API 密钥。
- 但上游 README 和 Docker 示例要求配置 `.env` 或环境变量 `API_KEY`、`API_URL`、`API_MODEL`，这些配置用于 AI 分析。材料没有说明缺少这些配置时服务能否启动，因此实际部署可能需要先提供这些变量；不要把真实值写入仓库。
- 适配器本身不包含任何实际凭据。若上游工具返回鉴权、权限、401/403 或密钥相关错误，适配器会抛出 `OBJECT_AUTH_REQUIRED`；若返回标的不存在或数据为空，则抛出 `OBJECT_NOT_FOUND`。

## 未实测情况

- 未实际启动上游服务，也未调用 `get_stock_price` 验证网络可达性、工具参数名、返回字段和数值。
- 未验证 FastApiMCP 0.3.4 的 `/mcp` 端点与网关 `type: http` 传输的协议兼容性；如网关无法握手，需要根据上游实际暴露的 MCP 传输方式调整网关配置。
- 未验证无 AI 配置时服务是否能够启动，也未验证 A 股、港股、美股、ETF、LOF 各市场的代码格式与返回结果。
- 未提供搜索能力：上游材料只列出按代码查询的分析与价格工具，没有可证实的证券搜索或代码解析工具。
