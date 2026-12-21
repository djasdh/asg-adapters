# Microlink 网页读取适配器（usefulapi）

## 上游与地址

- 适配器 ID：`microlink-by-usefulapi-2d14902a`
- 上游：Microlink MCP by usefulapi，版本 1.2.1，仓库 `m190/usefulapi-mcp`（子目录 `servers/microlink`），修订 `347880731655c71412a2fbb9f36fb9a38dec148e`
- 上游端点：`https://microlink.usefulapi.io/mcp`，传输方式为托管的 streamable HTTP，无需本地安装
- 产品页：`https://usefulapi.io/microlink/`

## 部署方式

上游是远端 HTTP MCP，本适配器通过 `gateway.yaml` 将三个只读原生工具分别绑定为独立来源，并由扩展统一引用：

- `microlink_metadata` → 对象类型 `web-page`
- `microlink_screenshot` → 对象类型 `screenshot`
- `microlink_pdf` → 对象类型 `pdf`

三个对象都以网页 URL 寻址，地址格式为 `microlink-by-usefulapi-2d14902a@<类型>=<URL 编码的 http/https 地址>`。冷启动时只要有 ref 即可直接调用，不依赖搜索或会话状态。`web-page` 返回的链接会指向同一 URL 的截图与 PDF 对象，截图与 PDF 返回的链接指回同一 URL 的网页元数据对象。

未绑定其余工具（`microlink_markdown`、`microlink_text`、`microlink_html`、`microlink_links`、`microlink_images`、`microlink_emails`、`microlink_technologies`、`microlink_lighthouse`、`microlink_extract`），也未绑定 `microlink_upgrade`、`microlink_cancel_subscription` 等 meta 工具；前者是因为节选未提供输入 Schema，后者不属于只读读取能力。

## 凭据要求

- 上游要求先完成 OAuth 登录，登录页会要求填写 Microlink 账号的 API key（在 `dashboard.microlink.io` 获取），服务端按用户校验并保存。
- 上游 README 明确说明：客户端配置中**只填 URL，不要添加 `Authorization` 头或 API key**。因此 `gateway.yaml` 未配置静态请求头。
- 未登录、登录失效或额度不足时，上游会以工具错误返回；适配器会识别常见认证类错误并抛出 `OBJECT_AUTH_REQUIRED`，其余上游错误按读取失败抛出。
- 免费额度为每月 50 次工具调用，Pro 为每月 10,000 次，Pro+ 为每月 100,000 次；本适配器不实现任何升级、取消订阅或写操作。
- 本文件不包含任何实际凭据。

## 未实测与不确定之处

- 本适配器未在真实环境中实测，上游 OAuth 登录在网关进程内是否可完成取决于网关的 OAuth 支持；若网关只能配置静态请求头，则可能无法完成登录并持续返回 `OBJECT_AUTH_REQUIRED`。
- 节选只给出了工具名称与一句话说明，没有提供各工具的输入 Schema。实现中调用上游时传入 `{ url }` 参数，这是依据 Microlink 公开 API 与工具说明做出的最小假设，尚未由上游 Schema 证实。
- 各工具的返回结构（是否在 `structuredContent` 中、字段名称、截图与 PDF 是否直接包含可访问链接）同样未在节选中给出，适配器按 MCP 常见形式解析 `structuredContent` 或文本 JSON，并仅校验顶层为非数组对象，未对具体字段做断言。
- 上游没有提供按关键词检索或列举网页的工具，因此本适配器未声明 `provides: ["search"]`，也不提供搜索入口。
