# Browserless 适配器（browserless-62a960c3）

## 上游与地址

- 上游：Browserless 官方 MCP 服务 `io.browserless/mcp`，版本 `1.57.0`。
- 托管地址：`https://mcp.browserless.io/mcp`。
- 官方 npm 包：`@browserless.io/mcp@1.57.0`，可执行命令 `browserless-mcp`，支持 stdio。
- 仓库：`https://github.com/browserless/browserless-mcp`。
- 本适配器只读调用材料中列出的 `pdf`、`screenshot`、`workflow` 三个上游工具，不实现搜索，不调用写操作。

## 对象与 ref

地址前缀为 `browserless-62a960c3@`，`resolve` 收到的是 `@` 之后的部分。参数不猜测字段名，而是由调用方提供 JSON 对象，适配器对其进行 base64url 编码/解码后原样传给对应上游工具。

- `browserless-62a960c3@pdf=<base64url(JSON 参数对象)>`
- `browserless-62a960c3@screenshot=<base64url(JSON 参数对象)>`
- `browserless-62a960c3@workflow=<base64url(JSON 参数对象)>`

示例：

```text
browserless-62a960c3@pdf=eyJ1cmwiOiJodHRwczovL2V4YW1wbGUuY29tIn0
browserless-62a960c3@screenshot=eyJ1cmwiOiJodHRwczovL2V4YW1wbGUuY29tIn0
browserless-62a960c3@workflow=eyJ3b3JrZmxvdyI6W119
```

前两个示例解码后为 `{"url":"https://example.com"}`；`workflow` 示例解码后为 `{"workflow":[]}`，仅演示地址编码形式，实际工作流参数需按上游工具 Schema 提供。

对象返回上游 `structuredContent`；若上游只返回文本或资源内容，则返回 `{type, content}`。上游工具错误不会被当作业务对象返回：鉴权相关错误映射为 `OBJECT_AUTH_REQUIRED`，未找到类错误映射为 `OBJECT_NOT_FOUND`，其余错误直接抛出。

## 部署与凭据

`gateway.yaml` 使用 stdio 启动固定版本的 npm 包，三个原生工具分别绑定为 `browserless_pdf`、`browserless_screenshot`、`browserless_workflow`，全部为 `adapter_only`。运行前需要：

- 设置环境变量 `BROWSERLESS_TOKEN`，值为 Browserless API Token；配置中只出现 `env:BROWSERLESS_TOKEN` 占位，不包含实际凭据。
- 网关运行环境可执行 `npx` 并能访问 npm 与 Browserless API。
- 默认使用 Browserless 的旧金山端点；如需区域端点或自建端点，可额外设置包支持的 `BROWSERLESS_API_URL`，本适配器未在配置中预设该项。

托管服务也支持 OAuth 登录或通过 `Authorization: Bearer <token>`、`?token=` 连接，但本部署采用 npm stdio 加 `BROWSERLESS_TOKEN`，未使用远端 OAuth。

## 未实测说明

本次交付没有实际 Browserless 凭据，未进行联网联调，因此未验证：各上游工具的输入 Schema、`workflow` 示例参数是否可执行、返回内容的具体结构、超时时间是否充足，以及当前网络下 npm 包和 Browserless API 的可达性。材料节选只给出了服务元数据、README 片段和部分源码，没有给出三个工具的完整输入/输出 Schema；适配器因此只做参数透传和结果包装，不推断 URL、全页截图等具体参数名。接入后应按实际上游 Schema 调整 ref 中的 JSON 参数，尤其是工作流参数。
