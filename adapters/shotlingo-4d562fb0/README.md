# shotlingo-4d562fb0

ShotLingo 上游 MCP 的 ASG 只读适配器。它只暴露 `screenshot`（截图模板或截图项目）和 `store`（已连接的 App Store / Google Play 应用）两类业务对象。所有读取都经由 `ctx.mcp.call` 调用上游私有只读工具，不写项目、不渲染、不上传、不创建或停止 A/B 测试。

## 业务地址

- `shotlingo-4d562fb0@screenshot=template:<id>`：截图模板。
- `shotlingo-4d562fb0@screenshot=project:<id>`：截图项目（截图集）。
- `shotlingo-4d562fb0@store=apple:<id>`：App Store 应用。
- `shotlingo-4d562fb0@store=google:<id>`：Google Play 应用。

`<id>` 必须与上游列表记录中用于稳定定位的字段完全一致，并按 URL 组件编码。适配器不会按名称做近似匹配；名称只在没有 `id`、`templateId`、`projectId`、`appId`、`appleId`、`packageName`、`slug` 等标识字段时作为最后的候选标识。

清单中的地址示例仅用于展示可解析的地址格式，不代表已经在真实账户中验证存在。`apple:6748750121` 取自上游 README 中的公开 App Store 示例 ID，但 `list_app_store_apps` 只返回当前 ShotLingo 账户已连接的应用，因此只有该应用已连接到账户时才能读到。`template-id`、`project-id`、`com.example.app` 是明显的格式占位符，不应作为真实调用目标。

## 业务输入与输出

### 搜索

输入：

- 自然语言或标识查询串 `query`，不能为空。
- `options.recallLimit`：期望返回的候选数，默认 20，限制在 1 到 50。
- `options.signal`：取消信号，会继续传给上游调用。

输出：标准搜索运行时的单行候选记录 `{ok, latencyMs, results}`。每条候选包含可解析的 `ref` 和单行 `text`，`text` 由对象类型、名称、标识和截断后的描述组成。查询匹配在适配器内对上游列表记录做大小写不敏感的包含判断。

错误时返回 `{ok:false, latencyMs, error:{kind:'api', message}}`。若四个列表工具全部失败，搜索失败；若部分成功，则只返回成功列表中的候选。

### 对象读取

`resolve(address, {signal, version}, ctx)` 每次从上游冷启动读取，不依赖之前的搜索、会话或工具列表缓存。它根据地址选择对应的列表工具，读取当前账户可见列表，按标识精确查找并返回：

```json
{
  "type": "store",
  "data": { "...上游列表记录原字段": true, "kind": "apple", "id": "6748750121" }
}
```

`data` 保留上游列表记录的原始字段，并补充 `kind` 和 `id`。不返回虚构字段。找不到时抛出 `OBJECT_NOT_FOUND`；需要登录、付费计划或商店授权时抛出 `OBJECT_AUTH_REQUIRED`；地址不合法时抛出 `OBJECT_INVALID_REF`；其他失败抛出 `OBJECT_READ_FAILED`。

## 上游工具与中间转换

| 业务能力 | 上游只读工具 | 适配器中的转换 |
|---|---|---|
| 搜索、读取截图模板 | `list_templates` | 从顶层数组或 `templates` / `items` / `results` / `data` 容器取出记录；用 `id`、`templateId`、`slug`、`name` 生成标识 |
| 搜索、读取截图项目 | `list_projects` | 从顶层数组或 `projects` / `items` / `results` / `data` 容器取出记录；用 `id`、`projectId`、`slug`、`name` 生成标识 |
| 搜索、读取 App Store 应用 | `list_app_store_apps` | 从顶层数组或 `apps` / `applications` / `items` / `results` / `data` 容器取出记录；用 `id`、`appId`、`appleId`、`bundleId`、`name` 生成标识 |
| 搜索、读取 Google Play 应用 | `list_google_play_apps` | 从顶层数组或 `apps` / `applications` / `items` / `results` / `data` 容器取出记录；用 `id`、`appId`、`packageName`、`bundleId`、`name` 生成标识 |

调用工具时不传业务参数（即 `{}`），因为材料没有给出这些列表工具所需的额外参数。上游响应优先读取 MCP 的 `structuredContent`，否则拼接 `content` 中的文本并尝试按 JSON 解析。

没有实现 `get_template`、`get_translations`、`get_usage`、`list_versions`、`list_trash`、`list_ab_tests`、`get_batch_status` 等工具对应的能力：材料没有提供它们的参数 Schema 和响应结构，直接猜测参数名会违反“只依据文档和 Schema”的要求。因此当前 `screenshot` 对象返回的是模板或项目的列表记录，而不是模板页面、文本槽位、翻译或版本详情。需要这些详情时，应由 Agent 直接使用 ShotLingo 上游工具，或等待补充上游 Schema 后再扩展。

## 公开数据与未实现项

上游 README 还公开了一个无需账户的 `GET https://mcp.shotlingo.com/audit` 商店页面审计接口，但材料中的 MCP 工具清单没有把它列为 MCP 工具，而本适配器被限制为只能通过 `ctx.mcp.call` 只读访问上游。因此没有把该 HTTP 接口包装成对象或搜索能力，也没有实现无凭据的公开示例。若后续上游提供对应的 MCP 工具，可再作为 `store` 的审计链接或独立对象加入。

## 部署与凭据要求

- 网关片段使用远端 Streamable HTTP 传输：`https://mcp.shotlingo.com/mcp`。
- 适配器不保存任何账户、密码、API Key 或私钥，也不在 YAML 中写静态密钥。
- 上游使用 OAuth 2.1 与 PKCE 登录，首次工具调用需要浏览器登录 ShotLingo 账户。MCP 连接器需要付费的 Pro、Plus 或 Studio 计划。若网关无法完成交互式 OAuth，或令牌未注入到上游 MCP 会话，读取会返回 `OBJECT_AUTH_REQUIRED`。
- `list_app_store_apps` 还需要在 ShotLingo 网页端连接 App Store Connect 密钥；若上游提示需要密钥，表示账户尚未配置。不要通过聊天、仓库文件或环境变量把私钥交给本适配器。
- `list_google_play_apps` 同样要求账户已连接 Google Play 且当前计划支持相应读取。
- 部署时需保证网关能访问 `https://mcp.shotlingo.com/mcp`，并为搜索调用设置足够的超时时间。片段中的 `timeout_ms` 为 30000。

## 未实测情况

- 没有使用真实 ShotLingo 账户执行过任何工具调用，因此未实测 OAuth 流程、付费计划差异、四个列表工具的实际参数、实际返回字段名和错误文案。
- 列表容器解析支持常见的顶层数组和包装键；如果上游实际返回的字段名不在支持范围内，会明确抛出“无法解析列表响应”，不会把空数组或错误文本当成数据。
- 地址示例未做在线解析验证；实际可用的标识必须在已授权账户的列表响应中确认。
- 搜索是全量列表读取后的本地过滤，不是上游全文检索；候选数量受 `recallLimit` 限制，可能因列表顺序截断，完整结果应由 Agent 调整查询或直接读取上游列表。
- 未实现模板详情、项目详情、截图页面、翻译、版本、回收站、渲染结果、批量任务状态和 A/B 测试等对象；这些能力的上游 Schema 在给定材料中不足。
