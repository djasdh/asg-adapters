# Screenshot Scout ASG 适配器

## 上游与地址

- 上游：Screenshot Scout MCP Server `0.7.0`，仓库 `screenshotscout/screenshotscout-mcp`。
- 官方托管地址：`https://mcp.screenshotscout.com/mcp/api-key`。
- npm 包：`@screenshotscout/mcp@0.7.0`。
- 本适配器通过本地 stdio 启动该 npm 包，并分别绑定 `capture_screenshot` 与 `get_webpage_markdown` 两个原生工具。

## 对象与引用

引用均由本适配器自身的命名空间开头，目标网页地址必须进行 URL 编码：

- `screenshot-scout-7ee4e063@screenshot=<地址>`：调用 `capture_screenshot`，固定使用 `format: "jpg"`、`resultMode: "url_only"`，返回 `data.capture` 中的上游捕获信息。
- `screenshot-scout-7ee4e063@image=<地址>`：同上，但固定使用 `format: "png"`。
- `screenshot-scout-7ee4e063@pdf=<地址>`：同上，但固定使用 `format: "pdf"`。
- `screenshot-scout-7ee4e063@webpage=<地址>`：调用 `get_webpage_markdown`，返回 `markdown` 文本及结构化的 `metadata`（若上游提供）。

示例：`screenshot-scout-7ee4e063@webpage=https%3A%2F%2Fexample.com%2F`。

引用自带目标地址，可直接冷启动解析，不需要先搜索、列出工具或建立会话。适配器没有搜索工具，因此未声明搜索能力。

## 部署与凭据

1. 部署环境需要 Node.js 22 或更高版本，以便通过 `npx` 启动上游 stdio 服务。
2. 需要 Screenshot Scout 账户及访问密钥，通过环境变量 `SCREENSHOTSCOUT_ACCESS_KEY` 提供。不要把实际密钥写入配置文件、引用或仓库。
3. 每次解析都会重新发起一次上游捕获或读取，会消耗账户额度；捕获结果地址是上游提供的临时地址。
4. `gateway.yaml` 仅向两个上游实例传递 `SCREENSHOTSCOUT_ACCESS_KEY`。如果所用 API Key 需要请求签名，还需在部署时给两个实例的 `env` 增加 `SCREENSHOTSCOUT_SECRET_KEY: "env:SCREENSHOTSCOUT_SECRET_KEY"`，并按上游说明提供该变量。带签名密钥时上游不支持直接提交 `html`，本适配器也不暴露该参数。
5. 官方托管端点只接受 `Authorization: Bearer <access_key>`，不支持需要签名的密钥；本配置选择 stdio 以保留更广的密钥兼容性。

## 未实测与限制

- 本适配器尚未使用真实访问密钥进行端到端实测；所有能力均要求已登录账户和有效额度。
- 上游文档未在给定材料中给出 `capture_screenshot` 成功响应的完整字段样例，因此适配器不臆造字段，而是原样保留 `structuredContent` 或解析后的 JSON 到 `data.capture`；纯文本临时地址封装为 `{ resultUrl }`，其他纯文本封装为 `{ text }`。
- 每个对象只覆盖一种固定输出格式或工具，未暴露视口、整页、选择器、广告拦截等可选捕获参数。
- 长网页的 Markdown 会合并上游返回的全部文本块；若上游未返回文本且结构化结果中也没有 `markdown` 字段，则按上游错误处理。
- 需要访问受限页面、地区限制页面或触发上游额度限制时，解析可能返回 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `OBJECT_UPSTREAM_ERROR`。
