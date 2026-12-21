# CometChat 文档适配器

## 上游与身份

- 适配器 ID：`cometchat-docs-85d5c119`
- 上游 MCP：`io.github.cometchat/docs-mcp`，版本 `0.3.0`
- 上游名称：CometChat Docs
- 远端地址：`https://mcp.cometchat.com/mcp`
- 传输方式：Streamable HTTP（`transport.type: http`）
- 仓库：`https://github.com/cometchat/docs-mcp`
- 适配器入口：`index.mjs`

## 提供的能力

当前只实现公开文档能力，均为只读：

- `document`：引用格式为 `cometchat-docs-85d5c119@document=<url-or-path>`，例如 `cometchat-docs-85d5c119@document=https://www.cometchat.com/docs/mcp-server`。解析时调用 `fetch_cometchat_doc_page`，按 URL 或站内路径读取完整文档。
- 文档搜索：搜索引擎 ID `gateway.search:cometchat-docs-85d5c119`。搜索时调用 `search_cometchat_docs`，将结果中的页面地址转换为 `document` 引用，并返回单行标题与摘要。

未实现 `recipe` 对象：节选只说明存在实现包工具，没有给出可冷启动使用的真实包标识符，不能编造示例 ID。未实现 `user` 对象：账户相关工具需要 CometChat 账号登录，节选未提供具体工具名、参数和响应结构。`get_cometchat_implementation_bundle` 与 `list_cometchat_bundles` 已在网关中绑定，供后续补充 recipe 对象时使用。

## 凭据要求

公开文档工具 `search_cometchat_docs`、`fetch_cometchat_doc_page`、`get_cometchat_implementation_bundle`、`list_cometchat_bundles` 无需账号、API Key 或认证头。当前实现没有引用任何环境变量或密钥。

上游说明中还提到登录后可用的应用、用户、设置、密钥和 Webhook 等账户工具，这些需要走 CometChat 登录流程，本适配器未调用，也未在网关配置中声明认证头。文件内不含实际凭据。

## 部署

将四个文件按名称部署，并在网关中加载 `gateway.yaml` 片段。该片段把上游四个原生工具分别绑定为独立 MCP 源实例，全部登记到 `extensions.cometchat-docs-85d5c119.mcp_sources`。`index.mjs` 通过 `ctx.mcp.call` 只调用这些已绑定实例，不直接访问网络。

若网关运行环境无法访问外网，需允许访问 `https://mcp.cometchat.com/mcp`。超时时间设置为 30 秒。

## 未实测与假设

当前仅根据提供的仓库节选编写，没有实际连接上游执行调用。以下内容需要在联网环境复核：

- `fetch_cometchat_doc_page` 的输入参数按文档描述使用 `url`。
- `search_cometchat_docs` 的输入参数按通用检索约定使用 `query` 与 `limit`；文档只明确提到按主题搜索以及可选的 `limit`，未展示完整的输入 Schema。
- 文档说明这些工具返回结构化结果，代码优先读取 `structuredContent`，并兼容位于文本内容中的 JSON；搜索结果假定为 `results` 或 `items` 数组，页面地址字段兼容 `url` 与 `pageUrl`，摘要字段兼容 `title`、`snippet`、`excerpt`、`description`。
- 搜索响应中的相对地址会基于 `https://www.cometchat.com` 补全并移除片段标识。

如实测发现字段名或错误码映射不同，只需调整 `index.mjs` 中的参数与结果规范化函数，不需要改变对象引用格式。
