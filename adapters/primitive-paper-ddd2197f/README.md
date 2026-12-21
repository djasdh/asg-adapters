# primitive paper 适配器

## 概述

- 适配器身份：`primitive-paper-ddd2197f`
- 上游服务：`au.com.primitiveai/paper`（primitive paper）
- 上游地址：`https://paper.primitiveai.com.au/mcp`，Streamable HTTP 远程 MCP
- 平台身份与适配器身份分开：平台为 primitive paper，本扩展包身份为 `primitive-paper-ddd2197f`

本适配器只对外提供两类业务原子能力：按引用读取单个 paper 对象，以及一次关键词搜索返回候选引用。不暴露写入、审批、撤销、表单答案读取、画布渲染等动作。

## 业务对象

共声明四种对象类型：

| 类型 | 含义 | 引用格式 | 上游读取方式 |
| --- | --- | --- | --- |
| `document` | Markdown 文档 | `primitive-paper-ddd2197f@document=<id>` | `open({ kind: "document", id })` |
| `form` | 表单本身，不含答案 | `primitive-paper-ddd2197f@form=<id>` | `open({ kind: "form", id })` |
| `slide` | 幻灯片演示 | `primitive-paper-ddd2197f@slide=<id>` | `open({ kind: "slides", id })` |
| `paper` | 任意种类的 paper 条目 | `primitive-paper-ddd2197f@paper=<kind>/<id>` | `open({ kind, id })` |

`paper` 支持的上游 kind 为：`document`、`sheet`、`slides`、`form`、`site`、`canvas`、`plan`。引用中的 `<id>` 会进行 URL 编码/解码；`paper` 引用的分隔符 `/` 前为 kind，其后为编码后的 id。

业务输入只有引用地址或搜索关键词。读取成功时返回 `{ type, data }`，其中 `data` 为上游 `open` 返回的原始对象；无法保证字段形状，适配器不裁剪、不伪造字段。引用格式非法时返回 `OBJECT_INVALID_REF`；上游明确报未找到时映射为 `OBJECT_NOT_FOUND`；上游要求认证时映射为 `OBJECT_AUTH_REQUIRED`；其他上游错误映射为 `OBJECT_UNAVAILABLE`。

## 搜索

搜索入口 ID 为 `gateway.search:primitive-paper-ddd2197f`，名称为 `primitive-paper-ddd2197f`，属于 `gateway.search` 分组。

- 输入：`query` 关键词，必填；`recallLimit` 仅用于本地截断候选数量。
- 上游工具：`find({ query })`。
- 输出：成功时为 `{ ok: true, latencyMs, results: [{ ref, text }] }`，每个候选的 `ref` 可直接交给对象读取，`text` 为单行标题/描述/网址摘要。
- 候选引用映射：`document` 映射为 `document` 类型，`slides` 映射为 `slide` 类型，`form` 映射为 `form` 类型，其余 kind 映射为通用 `paper` 类型。
- 失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。缺少 id 或 kind 的记录不会生成不可解析的引用。

搜索只负责返回候选，不自动读取候选详情；关联对象与后续读取由 Agent 根据 `ref` 决定。

## 上游工具与转换

网关仅绑定两个只读工具：

- `open`：由 `resolve` 直接调用，输入 `kind` 与 `id`，将上游对象原样作为 `data` 返回。
- `find`：由搜索运行时直接调用，输入 `query`，将上游结果列表规范化为单行候选引用。

中间转换仅包括：解析适配器引用、对引用中的 id 进行 URL 编解码、将业务类型映射为上游 kind、从上游响应中读取 `structuredContent` 或 JSON 文本、把上游结果映射为可寻址引用。不依赖之前的搜索、工具列表、会话或对话；已知合法引用即可冷启动读取。

## 部署与网关

`gateway.yaml` 中为 `open` 与 `find` 各绑定一个独立实例，均标记 `adapter_only: true`，并放入 `search.sources`。`extensions` 键严格使用 `primitive-paper-ddd2197f`，其 `mcp_sources` 引用上述两个来源。传输为远端 HTTP MCP，地址为 `https://paper.primitiveai.com.au/mcp`，超时 30 秒。

## 凭据与权限要求

上游为托管服务，需要 primitive paper 账号，并通过 OAuth 2.1 与动态客户端注册完成浏览器登录，不提供匿名公开读取，也没有静态 API Key 可直接写入配置。网关配置中未包含任何凭据。要实际调用 `open` 和 `find`，宿主或网关必须支持该远程 MCP 的 OAuth 登录流程，并为连接授予 `paper:read` 权限；写入权限 `paper:write` 与表单答案权限 `paper:responses` 不是本适配器所需权限。

## 未实测说明

当前没有可用账号与 OAuth 凭据，因此未对上游进行真实联网调用验证。对象读取与搜索的参数、工具名来自上游公开说明和仓库文档；上游响应中条目列表的具体字段名未获得实时 Schema 验证，代码对常见列表字段做了保守提取。各对象 `examples` 中的 id 仅演示合法引用格式，不保证对应实际存在的条目；在已登录且授权的环境中应替换为真实条目 id 使用。
