# 小红书笔记适配器

- 适配器 ID：`ai-smithery-blbl147-xhs-6fb778ed`
- 平台：小红书；适配器身份与平台分离，源码中不硬编码平台身份。
- 上游：`blbl147/xhs-mcp`（Smithery 上的 `ai.smithery/blbl147-xhs-mcp`，版本 1.6.0）。接口证据来自公开仓库的 `README.md`、`pyproject.toml`、`main.py` 节选和 Smithery 清单。
- 上游地址：`https://server.smithery.ai/@blbl147/xhs-mcp/mcp`（Streamable HTTP）。

## 提供的能力

### 搜索：`gateway.search:ai-smithery-blbl147-xhs-6fb778ed`

绑定上游 `search_notes`，按关键词搜索小红书笔记。返回结果中的引用格式为：

`ai-smithery-blbl147-xhs-6fb778ed@note=<24位笔记ID>?xsec_token=<xsec_token>`

结果文本为单行，包含标题、点赞数与原文链接。上游工具没有分页参数，本适配器不分页；`recallLimit` 只用于截断本次返回的结果数。

### 对象：`note`

绑定上游 `get_note_content`，读取单篇笔记的标题、作者、发布时间、点赞数、评论数、收藏数、链接、正文和封面。引用必须携带 `xsec_token`，该令牌来自上游搜索结果或首页推荐链接；上游接口明确要求参数 URL 带上 `xsec_token`，缺少令牌的引用无法解析，因此本适配器不生成无令牌引用，也不接受无令牌的 `note` 地址。

清单中的 example 仅演示 24 位笔记 ID 与令牌的格式，不是经过实测的真实笔记 ID；请不要把它当作可读取的数据示例。

### 未暴露的能力

- `get_note_comments`：上游返回的是按笔记聚合的格式化文本，且节选在评论字段解析处被截断，无法可靠确定单条评论的字段与可独立寻址的评论 ID，因此不生成不可解析的 `comment` 引用。
- `home_feed`、`check_cookie`：前者不是可独立寻址对象，后者用于凭据探测，未绑定。
- 上游还存在发表评论等写操作，按只读要求未绑定，也不会调用。
- `workflow` 在上游证据中没有对应业务对象和读取接口，未声明。

## 凭据与部署

`gateway.yaml` 通过远端 Streamable HTTP 绑定上游，只读取两个工具：`search_notes` 与 `get_note_content`。

- Smithery 远端要求 `Authorization` 请求头，值为 `Bearer <Smithery API Key>`。请把环境变量 `SMITHERY_API_KEY` 设置为完整的请求头值，即包含 `Bearer ` 前缀的令牌。仓库和本文件不包含任何实际凭据。
- 上游仓库实现依赖环境变量 `XHS_COOKIE`（从已登录的 web 小红书会话获取 Cookie）。使用 Smithery 托管实例时，需要该托管实例已配置有效的小红书登录 Cookie；否则上游会返回“cookie已失效”等文本，本适配器会抛出 `OBJECT_AUTH_REQUIRED`，搜索则返回失败结果。
- 本地备选部署方式为 Python 3.12 + `uv sync` + `uv run main.py`，并设置 `XHS_COOKIE`；上游不是固定 npm 包，仓库也没有给出可固定版本的本地命令路径，因此 `gateway.yaml` 未采用本地 stdio 启动。
- 已查证的上游读取能力均受登录或平台授权约束，没有发现可凭无凭据请求成功读取的公开示例，因此本适配器未声明无凭据示例。

## 未实测情况

- 未对 `https://server.smithery.ai/@blbl147/xhs-mcp/mcp` 发起真实调用；远端可用性、Streamable HTTP 握手与 `Authorization` 注入方式均未实测。
- 未验证 Smithery 托管实例是否已配置有效的小红书 Cookie，也未验证实际可用的 `xsec_token` 字符集与有效期。
- 对象与搜索解析依赖 `main.py` 节选中的文本模板（`标题:`、`点赞数:`、`链接:`、`内容:`、`封面:` 以及 `搜索结果：` 区块）。字段解析在模板变化、标题含换行、或上游返回其他错误文本时会报错或返回空结果；真实响应未实测。
- 未实测上游限流、超时、风控与 Cookie 失效时的实际 HTTP 或 MCP 错误形态；本适配器同时处理 `isError` 文本和已知失效提示文本。
