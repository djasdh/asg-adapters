# WikiDrive 单源适配器（`wikidrive-8d7f8a8c`）

本适配器只调用 WikiDrive 官方 MCP 的只读工具，对外提供两类业务对象和一项搜索能力。平台身份是 WikiDrive，适配器身份是 `wikidrive-8d7f8a8c`；上游工具名不会直接暴露为业务能力。

## 业务输入与输出

### 1. `chat`：读取一个指定聊天

- 输入地址：
  - `wikidrive-8d7f8a8c@chat=workspace=<uuid>`
  - `wikidrive-8d7f8a8c@chat=team=<slug>`
- 上游调用：`wikidrive_recall`，参数为 `topic: "general"`，再加 `workspace_id` 或 `team_slug`。
- 输出：`{ type: "chat", data }`。`data` 是上游返回的聊天页；若上游返回纯文本，则整理为 `{ text }`。
- 聊天消息、回复等“评论”内容随该聊天页内嵌在 `data` 中。上游没有提供按消息 ID 冷启动读取单条评论的只读工具，因此不声明独立的 `comment` 对象。

### 2. `review`：读取一个已保存的提示词或 Markdown 文档

- 输入地址：`wikidrive-8d7f8a8c@review=<uuid>`。
- 上游调用：`wikidrive_open`，参数为 `prompt_id`。
- 输出：`{ type: "review", data }`。`data` 保留上游返回的结构化内容；若上游只返回文本，则整理为 `{ text }`。
- 这里的 “review” 指可供 Agent 或用户审阅的 WikiDrive 已保存文档/提示词，不表示存在写入、审批或发布能力。

### 3. 搜索能力

- 引擎身份：`gateway.search:wikidrive`（`group: "gateway.search"`，`name: "wikidrive"`）。
- 输入：查询词，去空白后长度 1–100 个字符；`recallLimit` 控制返回候选数，默认 10，最多 50。
- 上游调用：`wikidrive_search`，参数为 `{ query }`。
- 中间转换：从上游结构化响应或文本响应中提取 `DOC[<uuid>]` 以及 UUID 标识，生成 `wikidrive-8d7f8a8c@review=<uuid>` 候选引用；候选文本取包含该标识的上游行，压缩为单行并限制长度。
- 输出：成功时为 `{ ok: true, latencyMs, results: [{ ref, text }] }`；失败时为 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

## 上游工具与转换汇总

| 业务能力 | 上游工具 | 必要转换 |
| --- | --- | --- |
| 搜索文档/提示词 | `wikidrive_search` | 把查询词传给上游；从结果中抽取文档 UUID 并生成 `review` 引用；结果文本压为单行。 |
| 读取 `review` | `wikidrive_open` | 将地址中的 UUID 原样作为 `prompt_id`；解析 `structuredContent`，否则解析文本 JSON 或保留为 `{ text }`。 |
| 读取 `chat` | `wikidrive_recall` | 将 `workspace=<uuid>` 转成 `workspace_id`，或将 `team=<slug>` 转成 `team_slug`；固定 `topic: "general"`。 |

没有调用写入类工具，也没有预取关联对象、翻页或评论；返回对象不生成 `links`，因为现有证据没有给出可验证的跨对象引用格式。

## 部署

1. 将四个源文件放入同一扩展包目录。
2. 在网关环境中设置授权变量。`gateway.yaml` 使用 `Authorization: "env:WIKIDRIVE_AUTHORIZATION"`，因此变量值应为完整的 HTTP 授权头值：`Bearer <WikiDrive OAuth access token>`。WikiDrive 令牌形如 `seed_at_...`，但不要把真实值写入仓库或 README。
3. 三个私有 MCP 源都指向官方远端端点 `https://wikidrive.app/mcp`，由网关分别绑定 `wikidrive_search`、`wikidrive_open`、`wikidrive_recall`。`extensions` 键严格为 `wikidrive-8d7f8a8c`。
4. 若要使用本地 stdio 桥接方式，可改用 `npx -y wikidrive-mcp@1.2.1` 并传入 `WIKIDRIVE_ACCESS_TOKEN`；本包交付的 `gateway.yaml` 采用远端 Streamable HTTP 方式，不依赖本地 Node 进程。

## 凭据要求

- 三个上游工具都声明需要 OAuth 读取范围，通常为 `seed:read`；当前材料没有提供无需凭据即可读取真实用户数据的 MCP 工具。
- 可先在本机执行 `npx wikidrive-mcp@1.2.1 --login` 完成浏览器 OAuth，再从 `~/.wikidrive/credentials.json` 取得访问令牌，填入网关环境变量。该文件是敏感凭据，不应提交。
- 远端方式只使用静态访问令牌，令牌过期后需要重新授权并更新网关环境变量。
- 上游返回未认证、401、403 或 OAuth 相关错误时，对象读取映射为 `OBJECT_AUTH_REQUIRED`；搜索返回 `ok: false` 并说明需要授权。
- 上游明确返回未找到类错误时，对象读取映射为 `OBJECT_NOT_FOUND`；空结果同样按未找到处理。

## 未实测情况与示例说明

- 当前没有 WikiDrive 账号凭据，因此没有对真实账号执行端到端调用；`wikidrive_search`、`wikidrive_open`、`wikidrive_recall` 的成功响应结构依据任务提供的工具契约与说明实现，纯文本回退路径用于兼容未给出 Schema 的返回形态。
- 现有证据没有公开可读的聊天 slug、工作区 UUID 或文档 UUID。清单中的 `chat=team=your-team-slug` 与 `review=00000000-0000-0000-0000-000000000000` 只是格式占位示例，不能直接读到真实对象；部署后必须替换为账号内实际存在的团队 slug 或 UUID。搜索运行时会用上游返回的真实 UUID 生成可解析的 `review` 引用。
- 未验证远端网关对 `Authorization: "env:..."` 的替换细节，因此 README 明确要求环境变量值包含 `Bearer ` 前缀。
- 未实测聊天分页、文档内容字段名、搜索结果文本的具体排版；适配器不假设这些字段，只做保留、解析和 UUID 提取。
