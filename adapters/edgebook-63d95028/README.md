# EdgeBook 单源适配器（edgebook-63d95028）

## 范围与证据

- 上游：EdgeBook MCP，远端地址 `https://edgebook-mcp.alexdubelko.workers.dev/mcp`，注册表版本 `0.7.1`。
- 适配器 ID：`edgebook-63d95028`。
- 注册表节选给出的业务对象：`log`、`note`、`review`、`screenshot`。
- 本适配器只提供对象读取，不绑定写入、统计或搜索工具；是否支持搜索需要上游提供可核对 `tools/list` 或搜索工具 Schema，本包未声明 `provides: ["search"]`。
- 注册表节选没有包含上游 `tools/list`、工具入参 Schema、响应示例或真实对象 ID。因此网关中的四个读取工具名及 `{ id }` 参数是最小读取绑定，部署前必须与上游实际 Schema 核对。

## 业务输入

调用方直接提交对象地址，不需要先调用内部工具或保存会话：

| 类型 | 地址格式 | 示例格式 |
| --- | --- | --- |
| 交易日志 | `edgebook-63d95028@log=<id>` | `edgebook-63d95028@log=REPLACE_WITH_REAL_LOG_ID` |
| 笔记 | `edgebook-63d95028@note=<id>` | `edgebook-63d95028@note=REPLACE_WITH_REAL_NOTE_ID` |
| 复盘 | `edgebook-63d95028@review=<id>` | `edgebook-63d95028@review=REPLACE_WITH_REAL_REVIEW_ID` |
| 截图 | `edgebook-63d95028@screenshot=<id>` | `edgebook-63d95028@screenshot=REPLACE_WITH_REAL_SCREENSHOT_ID` |

- `<id>` 是上游对象标识，按 URL 编码规则传入，适配器解码后原样交给上游。
- 示例中的 `REPLACE_WITH_REAL_*_ID` 是占位符，不是伪造的上游 ID。由于节选未提供真实对象 ID，实际部署时必须替换为上游返回的真实 ID 才能读到对象。

## 业务输出

成功时返回：

```js
{
  type: 'log' | 'note' | 'review' | 'screenshot',
  data: { /* 上游返回的对象 JSON */ }
}
```

- `data` 必须是 JSON 对象，原样保留上游字段；适配器不推断字段、不补造关联对象。
- 上游响应限定为 `structuredContent`，或 `content` 中 `type` 为 `text` 的 JSON 文本。
- 失败时抛出带 `code` 的错误：`OBJECT_INVALID_REF`、`OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`、`OBJECT_UPSTREAM_ERROR`。
- 本包不返回跨对象 `links`；节选没有可核对的关联引用字段。

## 上游工具与中间转换

| 业务对象 | gateway 源键 | 上游工具（待核对） | 调用参数 |
| --- | --- | --- | --- |
| `log` | `edgebook_log_get` | `get_log` | `{ id }` |
| `note` | `edgebook_note_get` | `get_note` | `{ id }` |
| `review` | `edgebook_review_get` | `get_review` | `{ id }` |
| `screenshot` | `edgebook_screenshot_get` | `get_screenshot` | `{ id }` |

中间转换：

1. 从业务地址解析对象类型和 `id`，校验格式及 URL 编码。
2. 通过 `ctx.mcp.call(<源键>, { id })` 只读调用上游工具。
3. 若 `isError` 为真，按错误文本映射授权、未找到或一般上游错误，不把错误内容当作对象返回。
4. 优先读取 `structuredContent`；否则读取 `content` 中的文本并解析 JSON。
5. 校验结果是非数组的 JSON 对象后返回 `{ type, data }`。

## 部署与凭据

- 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入网关扩展目录；`gateway.yaml` 的扩展键严格使用 `edgebook-63d95028`。
- 四个源均为远端 Streamable HTTP MCP，`adapter_only: true`，只允许通过本适配器读取。
- 注册表节选未声明认证方式。当前配置未添加认证头，适用于上游允许匿名读取的部署；若上游要求 OAuth Bearer Token 或 API Key，应在对应 `transport` 下增加 `headers`，并使用 `Authorization: "env:EDGEBOOK_TOKEN"` 这类 `env:NAME` 占位，不要把凭据写入文件。
- 本包本身不包含实际凭据，也不执行登录或令牌刷新。

## 未实测情况

- 未进行联网调用，也未获取上游 `tools/list`；上游是否公开了 `get_log`、`get_note`、`get_review`、`get_screenshot` 以及入参名是否为 `id` 尚未验证。
- 未验证上游对象 ID 的真实格式、响应是否直接返回对象、是否带包装字段，以及单对象响应是否需要额外参数。
- 未验证上游是否要求认证、匿名调用是否可用，以及远端是否支持当前网关的 Streamable HTTP 传输配置。
- 如果上游实际工具名或参数不同，只需调整 `gateway.yaml` 的 `tool` 和 `index.mjs` 中对应源键与调用参数；若响应包装不同，需要在 `parsePayload` 后增加对应字段提取。
