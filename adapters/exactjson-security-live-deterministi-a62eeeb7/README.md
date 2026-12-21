# ExactJSON Security API 目录适配器

适配器 ID：`exactjson-security-live-deterministi-a62eeeb7`。

## 上游

- 上游服务：ExactJSON Security MCP，版本线 `2.0.3`。
- 远端地址：`https://exactjson.com/mcp/security`。
- 本地替代启动方式：`npx -y exactjson-mcp@2.0.3 --pack security`，当前配置未使用该方式。
- 当前仅接入上游免费发现工具 `exactjson_catalog`。

## 对象与地址

仅声明 `api` 对象，表示安全工具包目录中的单个 API 端点定义。地址格式：

`exactjson-security-live-deterministi-a62eeeb7@api=/v1/oss/package-audit`

`resolve` 会调用 `exactjson_catalog`，从返回目录中按端点路径定位对应条目并返回。可用路径以上游目录实际返回为准，例如文档中列出的 `/v1/oss/package-audit` 和 `/v1/sec/cve-triage`。

未声明 `package`、`vulnerability` 和 `citation`：前两者对应的付费工具名称未在所给材料中明确给出，后者属于研究工具包而非当前安全端点。为避免猜测工具名和伪造数据，本适配器不提供这些对象。

## 部署

将 `gateway.yaml` 合并到网关配置，并部署本目录中的 `asg-extension.json` 与 `index.mjs`。无需安装 npm 依赖，网关通过远端 Streamable HTTP 访问上游。当前未声明搜索能力。

## 凭据要求

- 读取 API 目录无需凭据、无需 API Key，也无需钱包。
- 上游付费工具按次使用 Base 主网 USDC 结算，需要支持 x402 的客户端和专用低余额钱包；材料中提到的环境变量为 `BUYER_PRIVATE_KEY`，可选支出控制为 `MAX_PAYMENT_USD`、`MAX_SESSION_SPEND_USD`。本适配器当前不调用付费工具，因此 `gateway.yaml` 未配置这些变量，也未写入任何实际凭据。

## 未实测情况

- 未实际调用上游，未验证 `exactjson_catalog` 的真实响应结构。
- 实现优先读取 MCP `structuredContent`，否则解析文本内容中的 JSON，并按 `path`、`endpoint`、`route` 字段或目录键名匹配端点路径。若上游目录格式变化，会返回 `OBJECT_NOT_FOUND` 或 `UPSTREAM_ERROR`，不会构造假数据。
- 示例路径来自上游文档，实际能否在目录中命中取决于线上目录内容。
