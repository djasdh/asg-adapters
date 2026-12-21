# calotype-9a96e64a

Calotype 单源适配器。上游是 `dev.calotype/screenshot` 远程 MCP 服务，只有一个工具 `screenshot`：提交公开 http(s) 页面地址，返回该页面的 Chromium 渲染截图。

本适配器只暴露一个业务对象：`screenshot`。一次对象读取就是一次截图，会消耗 Calotype 的截图配额。

## 能力边界

- 不提供搜索能力。上游只有一个 `screenshot` 工具，没有搜索接口，因此 manifest 的 `provides` 为空，也没有 `engine` 导出。
- 不单独暴露 `image` 对象。截图图片是 `screenshot` 工具返回结果的一部分，没有独立地址，已内嵌在 `screenshot` 对象的 `data.imageBase64` 中。
- 不暴露 `web-page` 对象。上游不返回网页 HTML、DOM、正文或独立页面元数据，不能把截图摘要伪装成网页对象。
- 不提供 OCR、内容分析、页面抓取、批量导出或跨页面组合。需要这些能力时，由 Agent 在 Python 中基于截图对象自行处理。
- 不预取关联对象或后续屏幕。当前上游返回内容中没有可验证的结构化关联引用，因此不生成 `links`。

## 业务输入

地址格式：

```text
calotype-9a96e64a@screenshot=<percent-encoded-url>[?full_page=...&width=...&height=...&format=...&dark_mode=...&block_ads=...&scroll_y=...]
```

`<percent-encoded-url>` 必须是目标 URL 经 `encodeURIComponent` 后的结果。URL 自身的 `?`、`&`、`=` 会被编码成 `%3F`、`%26`、`%3D`，因此地址中第一个字面量 `?` 只用于分隔截图参数。

示例：

```text
calotype-9a96e64a@screenshot=https%3A%2F%2Fexample.com
calotype-9a96e64a@screenshot=https%3A%2F%2Fexample.com?format=png&dark_mode=1
```

目标 URL 限制：

- 仅支持 `http` 或 `https`。
- 最长 2048 个字符。
- 不能包含用户名或密码。
- 必须是公网地址；私有、回环、链路本地和云元数据地址由上游拒绝。

可选参数：

| 参数 | 取值 | 默认值 | 说明 |
|---|---|---|---|
| `full_page` | `0`/`1` 或 `false`/`true` | `false` | 是否抓取整页；上游最多支持 20000 px 高度。 |
| `width` | 100 到 3840 的整数 | `1280` | 视口宽度，单位 CSS 像素。 |
| `height` | 100 到 2160 的整数 | `800` | 视口高度，单位 CSS 像素。 |
| `format` | `png`、`jpeg`、`webp` | `jpeg` | 图片格式。 |
| `dark_mode` | `0`/`1` 或 `false`/`true` | `false` | 请求页面的深色配色。 |
| `block_ads` | `0`/`1` 或 `false`/`true` | `true` | 是否拦截常见广告和跟踪域名。 |
| `scroll_y` | 0 到 20000 的整数 | `0` | 抓取从该纵向位置开始的一屏。不能与 `full_page=1` 同时使用。 |

默认值采用上游 MCP `screenshot` 工具的默认值。适配器会把有效参数显式传给上游，避免与 Calotype HTTP API 的不同默认值混淆。

## 业务输出

`resolve` 返回：

```js
{
  type: 'screenshot',
  data: {
    url: 'https://example.com',
    format: 'jpeg',
    mimeType: 'image/jpeg',
    imageBase64: '...',
    imageBytes: 12345,
    summary: 'Screenshot of https://example.com ...',
    options: {
      full_page: false,
      width: 1280,
      height: 800,
      format: 'jpeg',
      dark_mode: false,
      block_ads: true,
      scroll_y: 0
    }
  }
}
```

字段说明：

| 字段 | 说明 |
|---|---|
| `url` | 解码后的目标页面 URL。 |
| `format` | 按上游实际返回的 MIME 映射出的格式：`png`、`jpeg` 或 `webp`。 |
| `mimeType` | 上游图片内容项返回的 MIME 类型。 |
| `imageBase64` | 上游返回的图片 base64 原文，不带 `data:` 前缀。 |
| `imageBytes` | 对 `imageBase64` 解码后得到的字节数。 |
| `summary` | 上游返回的文字摘要，可能包含页面状态、尺寸、滚动位置和配额使用情况；上游未返回文字时省略该字段。 |
| `options` | 本次读取实际使用的截图参数。 |

错误码：

- `OBJECT_INVALID_REF`：地址不是 `screenshot=...` 格式、URL 编码无效、URL 为空或过长、协议不是 http(s)、URL 含用户名密码、参数未知或超出范围、`full_page=1` 同时指定了非零 `scroll_y`。
- `OBJECT_AUTH_REQUIRED`：上游报告缺少 API key、API key 无效、401/未授权，或返回了要求配置 key 的错误。
- `OBJECT_READ_FAILED`：上游工具错误、网络/传输失败、空响应、未返回图片内容，或返回了不支持的图片 MIME 类型。

## 上游工具与中间转换

网关绑定：

- 私有源：`calotype_screenshot`
- 上游工具：`screenshot`
- 传输：`http`，地址 `https://calotype.dev/mcp?ref=mcp-registry`
- 适配器只通过 `ctx.mcp.call('calotype_screenshot', args)` 读取上游，不直接发起 HTTP 请求。

调用前转换：

1. 从地址中取出 `screenshot=` 后的内容。
2. 按第一个字面量 `?` 拆分 percent-encoded URL 与可选参数查询串。
3. 使用 `decodeURIComponent` 解码 URL，校验长度、协议和是否包含凭据。
4. 解析并校验 `full_page`、`width`、`height`、`format`、`dark_mode`、`block_ads`、`scroll_y`。
5. 合并上游 MCP 工具默认值，构造 `screenshot` 工具参数。`scroll_y` 为 0 时不发送，避免与 `full_page=true` 产生冲突。
6. 调用上游 `screenshot` 工具。不需要先获取任何内部 ID，也没有额外的标识转换。

调用后转换：

1. 检查 MCP 结果是否为 `isError`；是则读取文字内容并抛出带错误码的异常。
2. 在 `content` 数组中查找 `type: "image"` 的内容项，要求 `data` 为非空字符串且 `mimeType` 为 `image/png`、`image/jpeg` 或 `image/webp`。
3. 将 MIME 映射为 `format`，使用 `Buffer.from(data, 'base64').length` 计算图片字节数。
4. 将同一结果中的 `type: "text"` 内容合并为 `summary`。
5. 返回 `{ type: 'screenshot', data }`。

## 部署与凭据

部署文件：

- `asg-extension.json`
- `index.mjs`
- `gateway.yaml`
- `README.md`

`gateway.yaml` 已声明：

- `search.sources.calotype_screenshot` 为 `adapter_only: true` 的私有 MCP 源。
- `extensions.calotype-9a96e64a.mcp_sources` 仅包含 `calotype_screenshot`。
- 远端地址为 `https://calotype.dev/mcp?ref=mcp-registry`，超时设为 120000 毫秒，以覆盖上游截图和网络耗时。

凭据要求：

- 上游要求 `Authorization: Bearer <Calotype API key>`。
- 由于网关的 `headers` 使用 `env:NAME` 占位，部署时需设置环境变量 `CALOTYPE_AUTHORIZATION`，其值为完整的 `Bearer <key>`，而不是裸 key。
- 不要把真实 key 写入 `gateway.yaml`、`asg-extension.json`、`index.mjs` 或 `README.md`。
- 免费 key 可在 `https://calotype.dev/#key` 获取，或通过文档中的 `POST https://calotype.dev/v1/keys` 创建；免费计划有每月截图额度。
- 没有 key 时，上游不会返回截图，适配器会抛出 `OBJECT_AUTH_REQUIRED` 或 `OBJECT_READ_FAILED`。
- 没有需要安装的 npm 包；上游是远程 streamable HTTP MCP，不需要本地启动命令。
- 本适配器不注册搜索源，因此不需要在网关中增加搜索索引或搜索引擎配置。

## 未实测情况

- 编写环境中没有 Calotype API key，未对 `https://calotype.dev/mcp` 做真实在线调用，也未实际生成截图文件。
- 实现依据是 MCP Registry 条目、仓库中的 `clients/npm/src/tool.js`、`clients/npm/src/server.js`、`calotype/remote_mcp.py` 的文档描述以及接口说明；未验证线上服务当前返回的 MCP 内容块是否与仓库示例完全一致。
- 未实测：真实 key 鉴权、免费配额耗尽、私有地址被拒绝、超时、上游限流、图片格式返回值和 `full_page`/`scroll_y` 组合的实际行为。
- 首次部署后应使用真实 key 读取一个公开页面，例如 `calotype-9a96e64a@screenshot=https%3A%2F%2Fexample.com`，确认返回 `type: "screenshot"`、有效的 `imageBase64` 和 `mimeType`。如果上游响应结构变化，适配器会以 `OBJECT_READ_FAILED` 明确失败，不会伪造截图数据。
