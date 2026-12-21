# FinQuest 韩国股票适配器

适配器 ID：`finquest-korea-stock-kospi-kosdaq-da-1041f964`

## 上游

- 服务：`space.finquest/korean-stock-mcp`（FinQuest Korea Stock MCP — KOSPI·KOSDAQ, DART filings）
- 仓库：`https://github.com/finquest-kr/korea-stock-mcp`
- 页面：`https://mcp.finquest.space/`
- MCP 地址：`https://mcp.finquest.space/public/mcp`
- 传输：Streamable HTTP
- 凭据：公开端点无需 API Key、登录或注册。文档提到的 `https://mcp.finquest.space/standard/mcp` 需要 Google 登录，本适配器未使用。
- 数据来源：DART/OpenDART 与金融委员会公开数据。文档说明不包含盘中实时行情、海外或非上市公司。

## 已暴露能力

### stock

地址格式：`finquest-korea-stock-kospi-kosdaq-da-1041f964@stock=<6位代码>`

示例：`finquest-korea-stock-kospi-kosdaq-da-1041f964@stock=005930`

调用链：解析 6 位代码后，调用网关源 `finquest_korea_company`，其实际原生工具为 `company`，参数为 `{ "code": "<代码>" }`。返回上游 `company` 的对象响应。代码无需先搜索即可冷启动。

### price

地址格式：`finquest-korea-stock-kospi-kosdaq-da-1041f964@price=<6位代码>`

示例：`finquest-korea-stock-kospi-kosdaq-da-1041f964@price=005930`

调用链：调用网关源 `finquest_korea_price`，其实际原生工具为 `price`，参数为 `{ "code": "<代码>" }`。对象内容是上游 `price` 工具对应该代码的默认返回范围；上游文档说明价格为日线收盘数据，下一营业日更新。

### 搜索

搜索入口 ID：`gateway.search:finquest-korea-stock-kospi-kosdaq-da-1041f964`

调用网资源 `finquest_korea_search`，原生工具为 `search`，参数为 `{ "query": "<关键词>" }`。搜索结果仅保留能识别出 6 位股票代码的记录，并生成可再次解析的 `stock` 引用；同一代码会去重。`recallLimit` 在本地截断为 1 到 50 条，默认 20 条。未向上游传递数量参数，避免依赖未在文档中给出的可选参数。

## 未暴露的能力与原因

- `filing`、`search_filings`、`disclosures` 等公告能力未暴露。材料只给出了工具名称和公告功能说明，没有给出 DART 公告标识字段、输入 Schema 或可核验的公告实例地址，无法在不编造 `rcept_no` 等 ID 的情况下提供可解析的 `filing` 引用。
- `bonds`、`bond`、`etf`、`screen`、`earnings` 等其他工具同样缺少本次材料中的输入输出 Schema，因此未声明为对象或工具。

## 部署

1. 将本目录四个文件放入网关扩展目录，保持文件名为 `asg-extension.json`、`index.mjs`、`gateway.yaml`、`README.md`。
2. 网关读取 `gateway.yaml`。本适配器只使用远端 HTTP MCP，不需要安装 npm 包，也不需要设置环境变量。
3. 三个网关源 `finquest_korea_company`、`finquest_korea_price`、`finquest_korea_search` 必须存在，且 `tool` 字段与上表一致。
4. 适配器不包含任何实际密钥或凭据占位符。

## 未实测情况

本次编写没有向 `https://mcp.finquest.space/public/mcp` 发起网络请求，也没有执行 `tools/list` 或实际工具调用。材料未包含 `company`、`price`、`search` 的完整 JSON Schema，因此以下内容属于实现假设，需要在部署前实测确认：

- `company` 与 `price` 是否接受 `code` 字段，以及是否还要求市场、日期、分页等必填参数。
- `search` 是否接受 `query` 字段，以及返回数组中是否包含 `code`、`stock_code`、`stockCode`、`ticker`、`symbol` 或 `종목코드` 之一。
- 上游是使用 `structuredContent` 还是文本 JSON 返回结果；当前实现两者都尝试解析。
- `price=005930` 是否能无额外参数返回数据；若上游要求日期区间，该对象需要相应调整。
- 搜索只返回带有 6 位股票代码的记录；若上游搜索结果不含股票代码，将返回空列表而不是伪造引用。

实测时建议先直接调用 `tools/list` 核对三个工具的参数名，再分别验证 `stock=005930`、`price=005930` 和搜索查询 `삼성전자`。
