# WebExtract 适配器

适配器标识为 `webextract-9416a94a`，与上游平台身份分开。上游是 **WebExtract**，MCP 服务器名为 `dev.webextract/extract`，仓库为 `nyx464664816-stack/webextract`，材料中的版本为 `1.0.4`、提交为 `6799e1714740eabff8a9812d78cde29e9eae1807`。

- 上游地址：`https://api.webextract.dev/mcp`（streamable HTTP）
- 产品站点：`https://webextract.dev`
- 只使用只读工具 `extract_url`，不调用 `page_markdown`，也不调用任何写操作。

## 对象与地址

网页地址必须先做 URL 编码，再拼到 `=` 后；表格再追加从 0 开始的 `#索引`。网关按首个 `@` 分发，适配器只处理 `@` 后的部分。

| 对象 | 地址格式 | 说明 |
| --- | --- | --- |
| `product` | `webextract-9416a94a@product=<编码后的网页 URL>` | 返回上游识别出的商品；上游返回 `product: null` 时抛出 `OBJECT_NOT_FOUND`。 |
| `table` | `webextract-9416a94a@table=<编码后的网页 URL>#<索引>` | 返回该网页的第 N 个表格；索引越界抛出 `OBJECT_NOT_FOUND`。 |
| `web-page` | `webextract-9416a94a@web-page=<编码后的网页 URL>` | 返回页面标题、最终地址、Markdown、元数据等，并通过 `links` 关联商品和表格。 |

`product` 和 `table` 都会重新调用一次 `extract_url`，不依赖之前的搜索、会话或工具列表；已知地址可直接冷启动读取。`links` 只包含本次响应中真实存在且可解析的商品、页面和表格引用，不会为 `null` 商品或无效表格生成链接。

## 部署

将 `index.mjs` 与 `asg-extension.json` 放入扩展目录，并把 `gateway.yaml` 片段合并到网关配置。片段把唯一的上游原生工具 `extract_url` 绑定为 `webextract_9416a94a_extract_url`，只挂在扩展 `webextract_9416a94a` 下。

默认配置不带认证头，使用上游匿名免费额度。按材料，免费层为每 IP 每天 20 次，无需注册或密钥。

## 凭据要求

- 免费额度内不需要凭据，这也是默认配置能够匿名读取的路径。
- 超额或需要预付额度时，需要 WebExtract API Key。可在 `transport` 下自行增加认证头，值只能使用环境变量占位，不得把真实密钥写入 YAML：
  ```yaml
  headers:
    Authorization: "env:WEBEXTRACT_AUTHORIZATION"
  ```
  环境变量 `WEBEXTRACT_AUTHORIZATION` 的值应为 `Bearer <预付费 API Key>`。上游也接受 `x-api-key`，但同样只能通过 `env:` 占位注入。
- 上游材料说明 x402 按次支付适用于 REST，MCP 路径使用免费额度或预付 Key；因此本适配器不实现 x402 支付流程。
- 凭据缺失、失效或免费额度耗尽时，工具错误若包含支付、额度、密钥或未授权提示，会返回 `OBJECT_AUTH_REQUIRED`；其他上游失败返回 `OBJECT_UPSTREAM_ERROR`。该归类基于错误文本匹配。

## 未实测与限制

- 本适配器未在真实网关和真实上游上端到端实测，材料中也没有运行结果。上游 README 自己注明 MCP 路径未做支付测试。
- 材料给出了 MCP 端点和工具名 `extract_url`，但没有附 MCP 工具输入 Schema。本实现按上游文档中的 URL 参数，以 `{"url": "..."}` 调用 `extract_url`；若实际上游 Schema 不同，需要按真实 Schema 调整这一处调用参数。
- 材料说明提取结果包含 `markdown`、`product`、`tables`、`metadata` 等字段；实现要求响应是对象且包含字符串 `url` 与字符串 `markdown`，否则视为上游结构错误。表格必须有 `headers`、`rows` 和 `checks` 才会生成可解析引用。
- 上游没有提供搜索能力，因此本适配器不声明 `search`，也不提供搜索入口。
- 上游可能因 `robots.txt`、目标站点拒绝、超时或 404 返回工具错误；这些不会被当作业务对象。未对目标站点返回的 401/403 与上游自身凭据错误做额外区分。
