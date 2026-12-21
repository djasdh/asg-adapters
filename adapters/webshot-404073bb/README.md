# webshot-404073bb

Webshot 的 ASG 单源适配器。上游为 `site.webshot/webshot`（Webshot，仓库 `tuxxin/mcp`，修订 `bb01e784ce4932713e57ad013cd5f1553f76892f`，版本 `1.1.0`）。

## 上游与地址

- MCP 端点：`https://webshot.site/mcp`
- 传输：Streamable HTTP，仅接受 POST，无会话、无 SSE。
- 使用的原生工具：`capture_sandbox_webshot`
- 不提供搜索能力，因此没有搜索入口，也不声明 `search` 提供项。
- 上游的 `get_webshot_usage` 未暴露：它是额度查询工具，不是可独立寻址的业务对象。

## 对象与地址

仅提供两个可独立寻址的捕获对象：

- `screenshot`：公开网页的 JPG、PNG 或 WebP 截图。
- `pdf`：公开网页的 PDF 捕获。

每个 ref 编码了目标网页与捕获参数；解析 ref 会调用上游**重新捕获一次**，而不是读取历史记录。每次解析都会消耗免费或付费额度，并生成新的成品链接。成品链接约 72 小时后回收。

地址格式：

- `webshot-404073bb@screenshot?url=<URL编码的http(s)地址>[&format=jpg|png|webp][&viewport=desktop|tablet|mobile][&full_page=true|false][&theme=system|light|dark]`
- `webshot-404073bb@pdf?url=<URL编码的http(s)地址>[&viewport=desktop|tablet|mobile][&full_page=true|false][&theme=system|light|dark]`

默认值：`format=jpg`（仅截图）、`viewport=desktop`、`full_page=false`、`theme=system`。`full_page=true` 对应上游 2 个 credit，其余视口捕获为 1 个 credit。

无凭据示例：

- `webshot-404073bb@screenshot?url=https%3A%2F%2Fexample.com`
- `webshot-404073bb@pdf?url=https%3A%2F%2Fexample.com`

上游没有“按捕获 ID 读取网页/截图/PDF”的接口，也没有返回网页正文或独立页面元数据的工具。`web-page` 只是捕获的输入目标，不能独立于一次捕获而读取，因此未声明为对象，避免创建空壳对象或重复对象。

## 部署

将 `asg-extension.json`、`index.mjs` 与下面的网关片段部署到 ASG 网关。扩展键使用任务给定的适配器 ID；工具源键使用下划线形式，且每个原生工具单独绑定一个实例。

```yaml
search:
  sources:
    webshot_404073bb_capture:
      type: mcp
      adapter_only: true
      tool: capture_sandbox_webshot
      transport:
        type: http
        url: https://webshot.site/mcp
      timeout_ms: 90000
extensions:
  webshot-404073bb:
    mcp_sources:
      - webshot_404073bb_capture
```

超时设置为 90 秒，因为上游说明普通捕获约 2 至 15 秒，重页面可能接近 60 秒，建议客户端至少等待 90 秒。

## 凭据与额度

默认不发送 `Authorization` 头，使用免费额度：每个客户端 IP 每 15 分钟 5 个 credit，每 3 分钟恢复 1 个 credit。README 中的示例不包含任何实际凭据。

Webshot 也支持付费 API key（`wsk_` 前缀）。如部署环境需要切换到付费额度，可由运维在网关侧为该 HTTP 源增加：

```yaml
headers:
  Authorization: env:WEBSHOT_API_KEY
```

并将环境变量 `WEBSHOT_API_KEY` 设置为完整的 `Bearer <付费密钥>`。本适配器默认片段没有加入该头，以避免未配置环境变量时干扰免费访问。无效密钥或超出额度时，上游会返回工具错误，适配器会将其转为 `CAPTURE_FAILED`，并在消息中保留上游原因。

适配器是只读的：唯一的上游调用是无副作用的页面捕获（生成并返回截图/PDF 成品），没有调用任何写操作。

## 未实测与限制

- 未在真实运行环境中实测该适配器，也未实际请求 `https://webshot.site/mcp`；实现依据任务提供的上游 README、工具参数说明、输出字段说明与服务器元数据。
- 示例地址使用 `https://example.com`，按上游文档应可在免费额度内捕获，但未验证当时的站点可用性和额度状态。
- 只接受 `http` 或 `https` 绝对地址；上游会拒绝私有、回环和云元数据地址，此类失败以 `CAPTURE_FAILED` 返回。
- 解析只依赖 ref 本身和上游端点，不依赖之前的 search、工具列表、会话或对话。
- 成品链接是外部公开 URL；适配器不下载或缓存文件内容，也不保证 72 小时后仍可访问。
- `get_webshot_usage` 未绑定，因此无法通过本适配器查询剩余额度。
