# Levea 视频编辑器适配器

- adapterId：`levea-autonomous-ai-video-editor-37-df527091`
- 上游：Levea — Autonomous AI Video Editor，Streamable HTTP MCP 端点 `https://api.livecore.ai/api/v1/misc/mcp`
- 版本：`0.1.0`
- 对外能力：一个搜索入口，以及 `video`、`subtitle` 两类对象读取
- 所有上游调用只读，且都通过 `ctx.mcp.call` 完成

## 业务能力与输入输出

### 1. 搜索

搜索运行时身份：

- `group`：`gateway.search`
- `name`：`levea-video`
- `id`：`gateway.search:levea-video`
- manifest 的 `search_engines[0].id` 与运行时 `id` 相同

业务输入：

- `query`：关键词，例如项目名、模板名、`hormozi`、`podcast`
- `options.recallLimit`：最多返回多少条候选，未提供时默认 20

业务输出：

- 成功：`{ ok: true, latencyMs, results: [{ ref, text }] }`
- 失败：`{ ok: false, latencyMs, error: { kind: 'api', message } }`
- `results[].ref` 是可直接交给对象读取的引用
- `results[].text` 是单行摘要，不含换行

上游工具及中间转换：

1. 并行调用 `list_projects {}` 和 `list_caption_templates {}`
2. 从结构化结果中取项目数组和模板数组；兼容数组位于 `projects`、`templates`、`caption_templates`、`captionTemplates`、`items`、`results`，以及位于顶层、`data`、`result` 下的情况
3. 在本地按字段做关键词匹配：项目匹配 `name`、`title`、`description`、`summary`；模板匹配 `id`、`slug`、`template_id`、`name`、`description`、`summary`、`category`、`tags`
4. 将命中的项目转为 `video=<projectId>` 引用，将命中的模板转为 `subtitle=<templateId 或 slug>` 引用
5. 按 `recallLimit` 截断

说明：搜索是对上游列表结果的本地过滤，不是上游语义搜索。如果上游列表本身分页或截断，本适配器只覆盖上游实际返回的条目。

### 2. 读取视频项目 `video`

地址：

`levea-autonomous-ai-video-editor-37-df527091@video=<projectId 或项目名>`

业务输入：

- 项目 ID，或项目名；项目名必须精确匹配且唯一

业务输出：

- 成功：`{ type: 'video', data }`
- `data` 是 `get_project` 返回的结构化结果，保留上游项目字段及图层索引等附加字段
- 当前不返回 `links`

上游工具及中间转换：

1. 调用 `list_projects {}` 获取当前账号的项目列表
2. 先按 `id` / `projectId` / `project_id` 精确匹配；否则按 `name` / `title` 精确匹配
3. 没有命中时抛出 `OBJECT_NOT_FOUND`
4. 项目名命中多个且无法用 ID 唯一确定时抛出 `OBJECT_AMBIGUOUS`，不擅自取第一项
5. 取得唯一 `project_id` 后调用 `get_project { project_id }`
6. 将 `get_project` 的结构化结果作为 `data` 返回

示例：

`levea-autonomous-ai-video-editor-37-df527091@video=ChatGPT%20Review%20Demo`

该名称取自上游提交文档中的评审演示项目。若当前账号没有同名项目，会返回 `OBJECT_NOT_FOUND`；应先用搜索取得自己账号中的真实项目引用。

### 3. 读取字幕模板 `subtitle`

地址：

`levea-autonomous-ai-video-editor-37-df527091@subtitle=<templateId 或 slug>`

业务输入：

- 模板 `id`、`template_id`、`templateId` 或 `slug`

业务输出：

- 成功：`{ type: 'subtitle', data }`
- `data` 是 `list_caption_templates` 返回的单个模板记录
- 当前不返回 `links`

上游工具及中间转换：

1. 调用 `list_caption_templates {}`
2. 在返回数组中按 `id`、`template_id`、`templateId`、`slug` 精确匹配
3. 没有命中时抛出 `OBJECT_NOT_FOUND`
4. 多个记录命中同一标识时抛出 `OBJECT_AMBIGUOUS`
5. 返回匹配到的单个模板记录

示例：

- `levea-autonomous-ai-video-editor-37-df527091@subtitle=hormozi`
- `levea-autonomous-ai-video-editor-37-df527091@subtitle=karaoke`

`hormozi`、`karaoke` 是上游文档列出的内置模板 slug，读取时仍需账号凭据。

## 上游工具清单

| 网关私有源 | 上游工具 | 用途 | 是否只读 |
| --- | --- | --- | --- |
| `levea_list_projects` | `list_projects` | 搜索项目、按名称定位项目 | 是 |
| `levea_get_project` | `get_project` | 按 `project_id` 读取项目 | 是 |
| `levea_list_caption_templates` | `list_caption_templates` | 搜索字幕模板、按 id/slug 定位模板 | 是 |

未绑定或未调用任何写入、删除、渲染、导出、转写、`execute_action`、`execute_batch` 工具。`editor_health` 是无须凭据的健康检查，不是业务对象，未对外暴露。

## 未覆盖的对象

没有把 `podcast`、`short-video`、`audio`、`transcript`、`shipment` 声明为对象。原因是当前材料中没有可只读、可稳定定位且能给出真实引用的对应接口：

- `podcast`、`short-video` 在 Levea 中只是项目用途，没有独立于 `video` 的只读对象模型
- `audio` 资产虽可由 `list_assets` 列出，但缺少已知可用示例及稳定的单对象读取路径
- `transcript` 需要 `execute_action` 的读工具或 `transcribe_asset`，前者绑定的是通用写入工具，后者会创建转写产物，不符合本适配器只绑定只读工具的约束
- `shipment` 与 Levea 视频编辑器无关

## 部署

将本包四个文件按网关要求放置即可。`gateway.yaml` 中每个原生工具单独绑定一个私有 `mcp` 源，全部放入 `search.sources`，并列入 `extensions.levea-autonomous-ai-video-editor-37-df527091.mcp_sources`。

`index.mjs` 是无依赖的 Node ESM 单文件，建议 Node 18 及以上。远端 MCP 使用 Streamable HTTP，单次调用超时设为 30 秒。

## 凭据要求

- 需要在网关运行环境中设置 `LEVEA_API_KEY`，其值为 Levea API key
- 网关以 `Authorization: Bearer <LEVEA_API_KEY>` 访问上游；配置中只写 `env:LEVEA_API_KEY` 占位，不包含实际凭据
- 上游同时支持 OAuth 2.1 + PKCE，但静态网关配置使用 API key 头；OAuth 交互式登录不在本适配器内实现
- 除 `editor_health` 外，Levea 的业务读取需要登录凭据；本适配器不提供无凭据可读的公开动态业务数据
- 不要把实际 key 写入 `gateway.yaml`、`README.md` 或任何仓库文件

## 未实测情况

- 未使用真实 Levea 凭据做端到端实测；实现依据为上游 MCP 清单、工具定义、客户端代码和 README
- 上游列表结果的具体外层字段可能随版本变化；代码对常见的 `projects`、`templates`、`caption_templates`、`items`、`results` 以及顶层、`data`、`result` 包装做了兼容，但未在真实响应上逐一验证
- `get_project` 的 `data` 按上游结构化结果原样返回，未假设固定内部字段
- 搜索是列表结果上的本地关键词过滤，不保证覆盖上游未返回或已分页截断的数据
- `video=ChatGPT%20Review%20Demo` 依赖账号中存在同名项目；普通账号应先通过搜索获取自己的项目引用
- 字幕模板示例依赖上游内置模板 slug 仍然存在；若上游改名，会返回 `OBJECT_NOT_FOUND`
- 未验证上游限流、超时和错误文案的所有分支；上游错误会作为失败返回，搜索入口返回 `{ ok: false }`，对象读取抛出错误并尽量映射 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 等代码
