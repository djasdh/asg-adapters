# WarpCloud 适配器（warpcloud-17b922f0）

## 身份与范围

- 适配器 ID：`warpcloud-17b922f0`（manifest 的 `id` 与 `gateway.yaml` 的 `extensions` 键保持完全一致）。
- 上游平台：`co.warpcloud/warpcloud`，显示名称为 WarpCloud，上游版本 0.4.1。
- 上游 MCP 地址：`https://mcp.warpcloud.co/mcp`，协议为 streamable HTTP。
- 平台身份与适配器身份分开：WarpCloud 是上游服务；`warpcloud-17b922f0` 是本适配器身份。
- 本包只做只读访问，仅调用上游 `account` 与 `guide` 两个工具；不创建、修改、删除应用、表单、数据库或链接，不发送邮件，不运行计划任务。
- 本包不提供搜索能力：`provides` 为空数组，没有声明 `search_engines`，也没有导出 `engine`。上游材料中没有可查证的查询/搜索工具，因此不猜测搜索接口。

## 业务对象与输入输出

### `account`

- 引用格式：`warpcloud-17b922f0@account=self`
- 业务输入：无参数，固定读取当前已授权账户的概览。
- 业务输出：上游 `account` 工具返回的账户信息对象。若上游返回 `structuredContent`，直接作为对象返回；若返回文本内容且可解析为 JSON，则返回解析后的对象；若只有普通文本，则包装为 `{ "content": "……" }`，不编造其他字段。
- 上游工具：`account`
- 网关绑定名：`warpcloud_account`
- 实际调用：`ctx.mcp.call('warpcloud_account', {})`
- 必要转换：从 MCP 结果中读取 `structuredContent` 或 `content[].text`；`isError` 为真时按授权错误或上游不可用错误抛出；空响应抛 `OBJECT_UNAVAILABLE`。
- 示例：`warpcloud-17b922f0@account=self`

### `guide`

- 引用格式：`warpcloud-17b922f0@guide=<topic>`
- 业务输入：一个指南主题 `topic`。
- 允许的主题来自上游技能文档列出的 `guide` 主题：`warpcloud`、`build-app`、`app-design`、`app-database`、`make-form`、`local-to-live`、`app-runtime`、`app-sign-in`、`app-storage`、`app-schedules`、`app-frameworks`、`app-templates`、`share`、`page-ready`、`client-delivery`、`projects-and-domains`、`access`、`status`、`troubleshoot`。
- 业务输出：`{ "topic": "<主题>", "content": "<指南正文>" }`。
- 上游工具：`guide`
- 网关绑定名：`warpcloud_guide`
- 实际调用：`ctx.mcp.call('warpcloud_guide', { topic })`
- 必要转换：校验主题是否属于文档列出的主题；读取结果文本或结构化文本字段作为 `content`；正文为空时抛 `OBJECT_UNAVAILABLE`，不返回空壳对象。
- 示例：
  - `warpcloud-17b922f0@guide=status`
  - `warpcloud-17b922f0@guide=build-app`
  - `warpcloud-17b922f0@guide=share`

## 错误码与失败处理

- `OBJECT_INVALID_REF`：地址格式不受支持，或 `guide` 主题不在文档列出的主题中。
- `OBJECT_AUTH_REQUIRED`：上游返回未登录、未授权、令牌失效、需要 OAuth 或需要连接 WarpCloud 等错误。
- `OBJECT_UNAVAILABLE`：上游返回其他错误、空响应或无法读取的内容。

适配器不会把上游错误文本包装成正常对象返回；错误会作为异常抛出。

## 部署与网关

`gateway.yaml` 中每个上游原生工具单独绑定一个 adapter-only MCP 源：

- `warpcloud_account` → 上游工具 `account`
- `warpcloud_guide` → 上游工具 `guide`

两个源都指向 `https://mcp.warpcloud.co/mcp`，超时时间为 30000 毫秒；扩展键严格为 `warpcloud-17b922f0`，`mcp_sources` 列出上述两个源。

本包可直接按 `gateway.yaml` 配置部署到支持远程 HTTP MCP 源的网关中；不需要 npm 包或本地 stdio 进程。

## 凭据与登录条件

- 上游文档明确说明 WarpCloud 使用 OAuth 登录：用户在 MCP 客户端中打开 WarpCloud 页面登录并选择 Allow，不提供固定 API Key。
- 因此本包不包含任何实际凭据，也不默认配置静态 `Authorization` 头。部署侧必须让网关或 MCP 客户端完成 WarpCloud OAuth 授权，或提供已授权的 MCP 会话。
- 如果部署网关支持通过环境变量注入 OAuth 令牌，可由部署侧自行在 transport 中增加 `headers: { Authorization: "env:WARPCLOUD_AUTHORIZATION" }` 之类的占位配置；这是部署侧选择，不是本包默认行为，也不代表上游文档提供了固定密钥。
- 未完成登录或授权过期时，上游调用会失败，本适配器会抛出 `OBJECT_AUTH_REQUIRED`；不会伪造账户数据或指南内容。
- 上游文档没有提供无需凭据即可读取的公开动态数据示例，因此本包没有声明无凭据成功读取的示例。

## 未实测情况与边界

- 本包在无 WarpCloud OAuth 会话、无凭据的环境中生成，未实际调用线上 `account` 或 `guide` 工具，因此未验证真实账户响应字段、指南正文格式及网关的 OAuth 集成结果。
- 响应解析采用保守策略：优先使用 MCP `structuredContent`，其次尝试解析文本 JSON，再退回原始文本；不猜测账户字段名，也不把未知响应补造成业务数据。
- 上游 README 与技能文档只提供了工具用途和部分参数描述，没有提供 `settings`、`stats`、`comments`、`responses`、`logs`、`app_users` 等工具的参数 Schema 与响应 Schema，因此本包没有调用这些工具，避免猜测接口。
- 若后续上游调整工具名、`guide` 主题或响应结构，需要按实际文档与真实响应更新本包并重新验证。
