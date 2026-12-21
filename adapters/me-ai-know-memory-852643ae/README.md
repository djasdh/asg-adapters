# 知己记忆（me-ai-know/memory）适配器

## 上游信息

- 上游项目：`xfhxxffhh224/zhiji-mcp`（MCP 服务名 `me.ai-know/memory`，版本 `0.4.0`）
- 固定修订：`f009d25925c279260f79c5bd81285821d0736701`
- 服务地址：`https://ai-know.me/mcp`（Streamable HTTP 远端 MCP）
- 能力来源：上游提供的 `zhiji_profile_get` 与 `zhiji_workspace_assemble` 两个只读工具；写入、反馈和文件摄取类工具均未接入。

## 对象与地址

- `me-ai-know-memory-852643ae@profile=me`
  - 读取当前凭据所属用户的七层画像摘要，调用 `zhiji_profile_get`。
- `me-ai-know-memory-852643ae@workspace=<query>`
  - 围绕查询组装工作区上下文，调用 `zhiji_workspace_assemble`，返回相关记忆、画像、已确认事实与行为推断。
  - 查询必须非空；包含空格、`%`、`#` 等字符时请先做 URL 百分号编码。例如 `下周的工作安排` 可直接写入，也可写为 `%E4%B8%8B%E5%91%A8%E7%9A%84%E5%B7%A5%E4%BD%9C%E5%AE%89%E6%8E%92`。

## 凭据要求

- 上游要求 Agent Key，格式为 `mb-` 前缀的密钥，需先在 `https://ai-know.me/memory?tab=api` 注册并创建绑定账户的 Key。
- 网关环境变量 `MB_AUTHORIZATION` 必须填写完整的 HTTP 头值，即 `Bearer mb-你的密钥`。本文件不包含任何实际凭据。
- 两个对象都依赖该凭据；上游文档未提供无需凭据即可读取的对象示例，因此没有公开无凭据示例。缺少或无效凭据时，解析会抛出 `OBJECT_AUTH_REQUIRED`。

## 部署与网关

- 上游是已有远端 HTTP 服务，不需要本地 npm 进程，`gateway.yaml` 直接配置两个远端 MCP 工具来源，并将其绑定到扩展 `me_ai_know_memory_852643ae`。
- 本适配器只读，不暴露写操作；未声明搜索能力（`provides: []`），因为目标对象是画像与工作区上下文，而非记忆检索结果。
- 工作区组装在慢查询下可能耗时十余秒，因此超时设为 45 秒；画像读取超时为 30 秒。

## 未实测说明

- 以上实现依据上游仓库 README 与给定清单编写，未对线上 `https://ai-know.me/mcp` 发起真实请求，未验证实际账号下的返回结构、限流和错误文案。
- 返回值按上游结果处理：优先取 `structuredContent`，否则解析文本内容；文本不是 JSON 时按自然语言字符串返回。若上游实际结构不同，需要以真实响应进一步校准 `schema` 和解析逻辑。
- `zhiji_workspace_assemble` 仅传入文档列出的 `query` 参数，未指定 `maxResults`，使用上游默认值。
