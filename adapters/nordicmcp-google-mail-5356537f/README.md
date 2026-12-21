# NordicMCP Google 邮件适配器

## 上游

- 名称：NordicMCP — Google Mail
- 注册表标识：`eu.nordicmcp/google-mail`
- 仓库：https://github.com/pefman/nordicmcp.eu
- 文档：https://nordicmcp.eu/docs/integrations/google-mail
- 传输：托管 Streamable HTTP MCP
- 地址模板：`https://nordicmcp.eu/mcp/google-mail/{token}`

上游托管 Gmail 的读取与搜索能力，OAuth2 授权由 NordicMCP 代为处理。适配器只调用读取类工具，不调用发送、修改或删除等写操作。

## 对象与搜索

- `message`：单封 Gmail 邮件，引用格式为 `nordicmcp-google-mail-5356537f@message=<messageId>`。示例 `nordicmcp-google-mail-5356537f@message=18f2a1b3c4d5e6f7` 仅展示 ID 格式，不代表真实存在的邮件。
- 搜索入口 `gateway.search:nordicmcp-google-mail-5356537f`：把查询交给上游搜索，返回可继续 `resolve` 的 `message` 引用；正文已压成单行，避免候选被换行拆开。

## 凭据要求

需要 NordicMCP API 令牌（36 字符 UUID）。先在 https://nordicmcp.eu 连接 Google 账户并创建 Google Mail 集成的令牌，然后设置环境变量：

```sh
export NORDICMCP_GOOGLE_MAIL_TOKEN="<你的令牌>"
```

`gateway.yaml` 中只使用 `env:NORDICMCP_GOOGLE_MAIL_TOKEN` 占位，不含实际凭据。令牌位于 URL 路径中而不是请求头，网关需支持在 URL 中展开 `env:` 占位；若当前网关只展开 headers，请在部署时把占位替换为受控的密钥注入，不要写入仓库。未提供令牌或 Google 授权失效时，读取会失败并返回 `OBJECT_AUTH_REQUIRED`。

## 部署

1. 将本目录的 `asg-extension.json` 与 `index.mjs` 放入 ASG 扩展目录。
2. 将 `gateway.yaml` 片段合并到网关配置，配置两个 MCP 源：
   - `nordicmcp_google_mail_message` 绑定 `read_email`，用于 `resolve`。
   - `nordicmcp_google_mail_search` 绑定 `search_emails`，用于搜索。
3. 注入 `NORDICMCP_GOOGLE_MAIL_TOKEN` 后启动或重载网关。

## 未实测情况

- 本交付未使用真实令牌访问上游，因此未做线上端到端验证。
- 上游工具名 `read_email`、`search_emails` 及参数名 `messageId`、`query`、`maxResults` 依据常见 Gmail MCP 接口与公开描述整理，尚未在本账户的 `tools/list` 上核对；若 NordicMCP 实际暴露的工具名或参数不同，需要同步修改 `gateway.yaml` 的 `tool` 与 `index.mjs` 中的调用参数。
- 响应解析兼容 `structuredContent`、JSON 文本以及纯文本正文，但未实测上游每种返回形态；如实际字段名不同，可在 `extractData` 中补充对应解析。
- 搜索翻页上游未提供明确游标文档，因此本适配器只按 `recallLimit` 限制返回数量，不生成不可靠的翻页链接。
