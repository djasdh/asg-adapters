# 缝声 Mending Sounds 适配器

适配器 ID：`mending-sounds-ai-film-commercial-au-ba076787`。

## 上游

- 上游项目：`metagai/metag-mcp`（registry 条目 `com.metag-ai/mending-sounds`，仓库版本 0.3.0，MCP 服务器版本 1.3.0，revision `83ee3010e7101d799065c80b87163b34d577eebb`）。
- 远端 MCP 地址：`https://metag-ai.com/fengsheng/mcp`，使用 streamable HTTP。
- 官方说明指出该远端端点暴露缝声工具；Claude Code 的 npm 包额外带有 METAG 胶片桥接工具。本适配器只使用远端端点，不涉及本地浏览器登录流程。

## 对象与映射

- `movie=<job_id>` → `job_status({job_id})`。表示一次缝声制作任务，读取其状态和已产出的文件信息；返回的 `data.links.recipe` 指向同一任务标识的 `recipe` 文档。
- `recipe=<job_id>` → `get_recipe({job_id})`。返回逐镜头提示词与旁白文档。
- `price=<URL 编码的影片简述>` → `quote_film({prompt})`。官方说明这是 0 积分、不创建任务的免费报价，返回镜头清单与各档价格，属于只读用途。

所有对象均可仅凭 ref 冷启动读取，不依赖先前的搜索、工具列表或会话。未暴露 `make_film`、`generate_video`、`approve_run`、`promote_take`、`edit_image`、`synthesize_speech`、`run_director` 等会产生费用或修改状态的操作，也未暴露会打开浏览器或需要人工交互的操作。未提供搜索入口，因为材料中没有可查证的检索工具。

## 部署与凭据

- 网关通过 `MENDING_SOUNDS_AUTH` 环境变量注入 `Authorization` 请求头的完整值（例如 `Bearer <token>`）。凭据不得写入配置或仓库。
- 上游支持 OAuth 登录；若只有短期令牌，需要按官方指南重新授权并更新环境变量。未登录或令牌失效时，适配器会返回 `OBJECT_AUTH_REQUIRED`。
- 本适配器只通过 `ctx.mcp.call` 访问上游，不直接发网络请求，不写文件，不依赖额外 npm 包。

## 未实测说明

编写时没有可用凭据，因此未对远端端点进行真实调用验证。以下内容来自公开 README 与 registry 元数据，存在不确定性：

- 工具参数名按文档语义推断为 `job_id` 与 `prompt`；若上游实际参数名不同，需要按实际 Schema 调整 `index.mjs`。
- `get_recipe` 是否与 `job_status` 共用同一任务标识未在节选中明示，因此该对象与关联链接属于待验证映射。
- 未验证 `quote_film` 是否接受 `prompt` 字段及返回结构；适配器原样返回上游对象数据。
- 错误分类依据错误文本中的登录、权限和未找到关键词，未验证上游具体错误码。
- 未实现分页；`list_takes` 等集合型工具因返回结构未知未纳入。
