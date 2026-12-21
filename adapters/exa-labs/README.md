# exa-labs 适配器

## 上游与平台

- 上游项目：`exa-labs/exa-mcp-server`（Exa MCP Server，`ai.exa/exa`），版本参考 `3.7.0`。
- 上游地址：`https://mcp.exa.ai/mcp`（Streamable HTTP）。
- 平台身份：`exa-labs`；上游平台为 Exa，二者分开标识。

## 能力与对象

- 搜索：导出 `gateway.search:exa-labs` 搜索引擎，调用 Exa 原生工具 `web_search_exa`，返回公开 URL 引用，文本保持单行。
- 对象：`web-page`，引用格式 `exa-labs@web-page=<URL 编码的 http(s) 地址>`，例如 `exa-labs@web-page=https%3A%2F%2Fexample.com%2F`。解析时调用原生工具 `web_fetch_exa` 读取正文，返回 `{url,title,content}`。
- 内部完成地址解析、工具绑定、参数传递、响应解析与去重；`links` 未输出，因为当前只声明一个业务对象，没有额外的稳定业务关联。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入适配器目录。
2. 将 `gateway.yaml` 片段合并到网关配置；使用远程 HTTP MCP，无需安装 npm 包。
3. 网关根据 `mcp_sources` 绑定两个原生工具实例：`exa_labs_search` → `web_search_exa`，`exa_labs_fetch` → `web_fetch_exa`。

## 凭据要求

- 默认配置不携带凭据，直接访问公开托管端点 `https://mcp.exa.ai/mcp`。Exa 托管服务通常允许无密钥受限访问；如果上游要求或用户需要提高额度，可在对应 `transport` 中增加 `headers`，用环境变量占位传入 `x-api-key`（例如在网关运行环境中设置 `EXA_API_KEY`，配置中仅写 `env:EXA_API_KEY`），不要写入真实密钥。
- 若上游返回 401/403、鉴权失败或额度错误，对象解析会抛出 `OBJECT_AUTH_REQUIRED`，搜索会返回失败结果。

## 未实测说明

- 本适配器依据仓库文档与类型定义编写，未在当前环境实际连通 `https://mcp.exa.ai/mcp`，也未验证无密钥额度、具体返回字段和 HTML 转 Markdown 的文本格式。
- 上游若只返回纯文本而非 `structuredContent`，适配器会解析文本中的 URL 和标题作为回退；该回退对特殊排版可能不完整。
- 网页正文通过 `maxCharacters` 限制为 8000 字符；搜索返回上限为 20 条。上游限流或网络故障会按错误返回，不伪造数据。
