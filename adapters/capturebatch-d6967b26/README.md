# capturebatch-d6967b26

CaptureBatch 上游 MCP 的 ASG 单源适配器。上游地址为 `https://mcp.capturebatch.com/mcp`，提供批量网页截图、定时截图、运行记录、截图下载链接和 12 个月网页截图历史。

本适配器只暴露只读的 `screenshot` 业务对象和一个按网页 URL 查询历史截图的搜索入口。不创建截图、不创建或修改集合、不修改定时任务，也不下载或解压 ZIP。

## 业务输入

### 对象读取

引用格式：

```text
capturebatch-d6967b26@screenshot=<urlencode(URL)>@<ISO8601时间>[@desktop|mobile]
```

各段含义：

- `URL`：要查看的公开网页地址，必须经过 `encodeURIComponent` 编码，只接受 `http` 或 `https`。
- `ISO8601时间`：目标截图的时间，例如 `2026-12-20T07:00:00.000Z`。适配器按时间戳与上游历史记录精确匹配。
- `desktop` 或 `mobile`：可选设备段。省略时仅按时间匹配；若同一时间存在多条记录则报错，不会擅自取第一条。

示例：

```text
capturebatch-d6967b26@screenshot=https%3A%2F%2Fexample.com@2026-12-20T07%3A00%3A00.000Z@desktop
```

示例表示读取账户中 `https://example.com` 在 `2026-12-20T07:00:00.000Z` 的桌面截图。要成功读取，账户必须确实保存了该网页在该时间的截图；示例不虚构上游内部捕获 ID。

### 搜索

搜索查询必须是一个完整的 `http(s)` 网页 URL，不支持关键词、域名片段或自然语言。搜索返回该网页在 CaptureBatch 历史中保存的截图候选，顺序沿用上游返回顺序。

## 业务输出

### `resolve`

成功时返回：

```js
{
  type: "screenshot",
  data: {
    // get_capture 的原始对象，通常包含有效期为 60 分钟的私有下载链接
  }
}
```

`data` 是上游 `get_capture` 的结构化结果；本适配器不修改其中的链接、格式或有效期字段。私有链接可能允许任何持有者访问，应由调用方妥善保管。

失败时抛出带 `code` 的错误：

- `OBJECT_INVALID_REF`：引用格式、URL 编码、协议或时间格式无效。
- `OBJECT_NOT_FOUND`：历史中找不到匹配截图，或同一时间与设备匹配到多条记录，或记录缺少内部 ID。
- `OBJECT_AUTH_REQUIRED`：上游返回鉴权、OAuth、登录或 401/403 类错误。
- `OBJECT_UPSTREAM_ERROR`：上游报错、响应为空、JSON 无效、缺少记录数组或返回结构不符合预期。

### `engine.search`

成功时返回：

```js
{
  ok: true,
  latencyMs: 12,
  results: [
    {
      ref: "screenshot=https%3A%2F%2Fexample.com@2026-12-20T07%3A00%3A00.000Z@desktop",
      text: "https://example.com | 2026-12-20T07:00:00.000Z | desktop | 状态"
    }
  ]
}
```

每个 `ref` 都可直接交给 `resolve`，不依赖先前的搜索会话。每条候选文本保持单行，包含网页 URL、时间、设备和上游提供状态。`results` 最多返回 `options.recallLimit` 条，未提供时默认 20 条，上限 100 条。

失败时返回：

```js
{
  ok: false,
  latencyMs: 5,
  error: { kind: "api", message: "失败原因" }
}
```

## 上游工具与中间转换

| 原生工具 | 用途 | 适配器中的位置 | 转换 |
| --- | --- | --- | --- |
| `get_url_history` | 读取一个网页地址跨运行的带日期截图历史 | 搜索、`resolve` 的第一步 | 参数为 `{ url }`；从 `structuredContent` 或首个文本 JSON 中解析结果；接受顶层数组或 `captures`、`history`、`items`、`results`、`entries` 数组；读取记录中的时间字段并归一化为毫秒，读取设备字段并归一化为 `desktop`/`mobile` |
| `get_capture` | 获取单个截图或 PDF 的 60 分钟私有链接 | `resolve` 的第二步 | 仅在历史中唯一匹配到一条记录后，取记录中的 `capture_id`、`captureId`、`id` 或 `uuid`，调用 `{ capture_id }`，原样返回对象 |

时间字段兼容 `captured_at`、`capturedAt`、`created_at`、`createdAt`、`timestamp`、`date`、`run_date`、`runDate`、`at`。设备字段兼容 `device`、`device_type`、`deviceType`、`viewport`。这些兼容处理只用于读取同一份上游响应中的实际字段，不预取截图下载链接；搜索阶段绝不调用 `get_capture`。

`resolve` 的流程是：解析业务引用中的 URL、时间和设备，调用一次 `get_url_history`，在返回记录中精确筛选唯一目标，再调用一次 `get_capture`。调用者无需先搜索或获取内部捕获 ID。

## 未暴露的上游能力

- `alert` 与 `email`：上游文档只说明定时 PNG 可触发视觉变化邮件，没有提供读取告警或邮件列表的工具，因此不声明这两个对象，也不把写操作或通知配置伪装成可读对象。
- `capture_urls`、`create_collection`、`update_collection`、`schedule_collection`、`pause_schedule`、`download_run`、`get_usage`、`get_account_status`、`list_collections`、`list_runs`、`get_run`：这些工具不属于本适配器对外承诺的截图定位与读取链路；其中写工具不接入。运行、集合和用量数据没有作为本适配器的业务对象声明。

## 部署

`gateway.yaml` 将 `get_url_history` 与 `get_capture` 分别绑定为两个私有 MCP 源实例，均连接远端 Streamable HTTP 地址 `https://mcp.capturebatch.com/mcp`，并同时列入 `extensions.capturebatch-d6967b26.mcp_sources`。`capturebatch_d6967b26_get_url_history` 和 `capturebatch_d6967b26_get_capture` 是适配器私有源，不作为通用 MCP 工具直接暴露。

部署时把三个源文件放入同一扩展目录，确保网关能够加载 `index.mjs` 的 `resolve` 与 `engine`，并按 `asg-extension.json` 注册 `screenshot` 对象和搜索入口。

## 凭据要求

CaptureBatch 托管服务要求 CaptureBatch 账户，并使用 OAuth 2.1 与 PKCE 在浏览器中完成授权。上游没有提供静态 API Key 配置项；`gateway.yaml` 因此不写任何密钥或伪造的 `Authorization` 请求头。网关必须支持对该远端 MCP 执行 OAuth 发现、浏览器授权和令牌保存。若网关只能启动本地 stdio 进程，可改用上游提供的 `capturebatch-mcp` 启动器：`npx -y capturebatch-mcp@1.0.1`，首次运行会打开浏览器登录；这需要在网关配置中替换传输方式，并保证 Node.js 20 或更高版本及可用的令牌缓存目录。

账户套餐和额度由 CaptureBatch 管理；免费账户每月 50 次捕获，付费账户每月 2,000 次。本适配器的读取会产生上游请求，但不会主动创建新捕获。

## 未实测情况

- 编写时没有可用的 CaptureBatch 账户或 OAuth 授权，因此未向 `https://mcp.capturebatch.com/mcp` 发起真实请求，也未验证网关的 OAuth 流程。
- 任务提供的材料只有上游工具说明，没有工具输入 Schema 和响应 Schema。参数名 `url`、`capture_id`，以及历史结果中的记录数组、时间、设备、内部 ID 字段名，是按上游文档语义和常见命名实现的；代码采用多字段别名的防御式解析，但仍可能与真实 Schema 不一致。
- 对象示例使用公开 URL 与一个具体时间坐标，目的是演示可直接解析的业务引用格式；该坐标只有在账户实际保存了对应截图时才能成功读取。搜索入口的查询示例 `https://example.com` 同样要求账户中存在该网页的历史记录。
- 未验证上游 `get_url_history` 是否一定返回内部捕获 ID，也未验证 `get_capture` 的实际响应字段；若上游不提供所需字段，适配器会明确报错，不会返回伪造数据。
