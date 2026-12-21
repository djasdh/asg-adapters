# SYNCDATE 日历事件适配器

适配器 ID：`syncdate-7effff22`。

## 上游

- 服务：SYNCDATE（`app.syncdate/mcp`）
- 仓库：https://github.com/syncdate/syncdate-plugins
- 远端 MCP 地址：https://syncdate.app/api/mcp
- 传输方式：Streamable HTTP
- 主要用途：读取 Google、Outlook、iCloud 等已连接日历中的事件

本适配器只提供只读的 `event` 对象，不提供搜索、事件列表、空闲时间查询或任何写操作。事件通过以下地址定位：

```text
syncdate-7effff22@event=<eventId>
```

`eventId` 是 SYNCDATE 事件标识；如果标识中含有地址不允许直接出现的字符，可在地址中使用百分号编码。解析后适配器会调用上游 `get_event`，并把返回的事件作为对象数据返回。

## 部署

将 `gateway.yaml` 中的 `syncdate_event` 和 `syncdate-7effff22` 配置合并到网关配置中，并让 `index.mjs` 与 `asg-extension.json` 位于同一扩展目录。上游通过远端 HTTP MCP 启动，不需要安装本地 npm 包。

## 凭据要求

- SYNCDATE 账户类工具使用浏览器 OAuth，不使用 API Key。
- 用户需要先在 SYNCDATE 中登录，并按需连接 Google、Outlook 或 iCloud 日历账户。
- 网关部署环境需要支持该远端 MCP 的 OAuth 授权流程；本适配器不包含、也不接收任何实际凭据。
- 未登录或授权失效时，上游错误会被映射为 `OBJECT_AUTH_REQUIRED`。

## 未实测情况

本次材料只包含官方注册表和 README 节选，没有包含上游工具目录、`get_event` 的完整入参 Schema 或真实响应样例。因此：

- 未对真实 SYNCDATE 账户进行端到端实测。
- 适配器按 `get_event` 接收 `{ eventId }`、返回带 `id` 的事件对象这一最小契约实现；部署前应核对实际工具名、参数名和响应结构，必要时调整 `index.mjs` 与 `gateway.yaml`。
- 示例中的事件标识仅用于展示地址格式，不保证对应真实存在的事件。
- 由于没有可核验的搜索工具 Schema，未声明 `search` 能力，也未实现事件列表或分页。
- OAuth 在网关中的具体配置方式取决于网关版本，本文件只声明远端地址和工具绑定。
