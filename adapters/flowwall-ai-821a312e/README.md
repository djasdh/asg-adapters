# FlowWall AI 单源适配器（flowwall-ai-821a312e）

## 身份与边界

- 适配器 ID：`flowwall-ai-821a312e`，与上游平台身份分开命名。
- 上游平台：FlowWall AI，官方 MCP 仓库标识 `flowwallai/flowwall-mcp` / `io.github.flowwallai/flowwall-mcp`。
- 上游传输：远端 Streamable HTTP，端点为 `https://www.flowwall.ai/api/mcp`。
- 本适配器只读：仅通过 `ctx.mcp.call` 调用查询类上游工具，不创建画布、不添加节点、不运行生成任务、不上传文件、不导出视频。
- 对外业务能力只有两类：按引用冷启动读取一个对象或一页目录；通过一个搜索入口返回候选引用。调用方不需要先读取内部 ID 再手工拼参数。

## 业务对象与能力

### 1. `audio`：声音目录与单个声音

业务输入引用：

- `flowwall-ai-821a312e@audio=voices:public`：读取公共 TTS 声音目录，调用 `list_tts_voices({})`。
- `flowwall-ai-821a312e@audio=voices:mine`：读取当前账号可见的自定义/社区声音目录，调用 `list_my_voices({})`。
- `flowwall-ai-821a312e@audio=voice:<voice_id>`：读取指定声音。`voice_id` 使用目录中暴露的引用标识，例如 `elevenlabs:<id>`、`saved:<id>`、`published:<id>`。

业务输出：

- 目录地址返回 `{type: "audio", data: {source, total, items}}`。`items` 中每项包含 `ref`、`text` 和 `voice_id`，`ref` 可直接用于读取单个声音。
- 单个声音地址返回 `{type: "audio", data: 上游声音记录 + voice_id, links: {guide}}`。
- `links.guide` 指向工作流技能 `mcp:flowwall-audio-voice-studio`，由 Agent 按需继续读取。

上游工具与必要转换：

- `list_tts_voices`、`list_my_voices`。
- 目录响应从 `voices`、`tts_voices`、`my_voices`、`saved_voices`、`community_voices`、`items`、`results` 或 `data` 包装中提取数组。
- 公共声音若没有现成绑定前缀，规范化为 `elevenlabs:<原始 id>`；账号声音按来源规范化为 `saved:<原始 id>` 或 `published:<原始 id>`。上游若已返回 `ref`/`binding` 或带前缀的 id，则保留原值。
- 单个声音读取不要求调用方先取内部数字 ID：适配器先按前缀选择目录，再在目录中按完整标识或原始 ID 精确匹配；找不到时抛出 `OBJECT_NOT_FOUND`，不取近似项。
- 这是声音对象，不是音频文件或音频生成任务；本适配器不触发 TTS、音乐生成或上传。

### 2. `video`：视频模型详情

业务输入引用：

- `flowwall-ai-821a312e@video=model:<model_id>`。
- 文档中明确出现的模型示例：`seedance_2_5`、`kling_4_5_preview`。

业务输出：

- 返回 `{type: "video", data: 上游模型详情对象, links: {director, finishing}}`。
- `links.director` 指向 `workflow@skill=mcp:flowwall-director-craft`，`links.finishing` 指向 `workflow@skill=mcp:flowwall-hybrid-finishing`。

上游工具与必要转换：

- `get_node_kind_details({kind: "video", model: <model_id>})`。
- 允许的模型标识限定为字母、数字、下划线、点和连字符；不符合格式的地址直接报 `OBJECT_INVALID_REF`，不调用上游。
- 只读取模型目录详情，不读取或创建生成任务，不把生成结果当作模型对象。

### 3. `workflow`：工作流技能或 Flow 画布

业务输入引用：

- `flowwall-ai-821a312e@workflow=skill:<skill_id>`：例如 `mcp:flowwall-canvas-architect`、`mcp:flowwall-audio-voice-studio`、`system:...`、`ref:...`、`pack:...`。
- `flowwall-ai-821a312e@workflow=flow:<flow_id>`：账号中的 Flow 画布标识。该标识通常先由搜索结果提供，也可直接使用已知画布标识。

业务输出：

- 技能地址返回 `{type: "workflow", data: get_skill 返回内容}`。
- 画布地址返回 `{type: "workflow", data: get_canvas(detail="compact") 返回内容, links: {guide}}`。
- 画布对象的 `links.guide` 指向 `workflow@skill=mcp:flowwall-canvas-architect`。

上游工具与必要转换：

- `get_skill`：使用 `{skill_id: <skill_id>}` 读取服务器托管技能或参考文档。
- `get_canvas`：使用 `{flow_id: <flow_id>, detail: "compact"}` 读取画布摘要。
- 技能标识按文档中的 `mcp:`、`system:`、`ref:`、`pack:` 形式校验；画布地址只接受安全的标识字符。
- 只读画布内容，不调用 `update_nodes`、`run_nodes`、`publish_template` 或导出类工具。

### 4. 搜索入口

入口身份：`engine.id = "gateway.search:flowwall-ai-821a312e"`，`engine.group = "gateway.search"`，`engine.name = "flowwall-ai-821a312e"`，与 manifest 的 `search_engines[0].id` 一致。

业务输入：

- `query`：非空搜索词，支持中文或英文；空查询返回 `{ok:false, error:{kind:"api", message:"查询不能为空"}}`。
- `options.recallLimit`：可选，正整数，默认 20，最大 50。

业务输出：

- 成功返回 `{ok:true, latencyMs, results:[{ref, text}, ...]}`，每个 `text` 经压缩为单行，避免被拆成多个候选。
- 失败返回 `{ok:false, latencyMs, error:{kind:"api", message:"失败原因"}}`。

上游工具与中间转换：

- `list_skills({query})`：获取服务器技能候选，校验技能标识后生成 `workflow@skill=...` 引用。
- `list_node_kinds({})`：从 kinds/node_kinds/groups 或直接 video/video_models 字段中提取视频模型，按查询词在本地过滤，生成 `video@model=...` 引用。
- `list_tts_voices({})`：读取公共声音目录，按名称、语言、提供方等本地过滤，生成 `audio@voice=...` 引用。
- `list_flows({})`：读取账号画布列表，按名称和描述本地过滤，生成 `workflow@flow=...` 引用。
- 四个读取并行执行，结果按 `ref` 去重后截断到 `recallLimit`。搜索不预取候选对象详情，也不把上游工具错误包装成候选。
- 搜索覆盖工作流技能、Flow 画布、视频模型和公共声音；不覆盖账号私有声音、模板、生成任务、素材或节点级详情，这些需通过相应对象或上游其他能力另行处理。

## 错误处理

- 地址格式错误：`OBJECT_INVALID_REF`。
- 上游明确表示认证、令牌、登录或权限不足：`OBJECT_AUTH_REQUIRED`。
- 单个声音在目录中不存在：`OBJECT_NOT_FOUND`。
- 其他上游错误、空响应、缺少必要数组字段：抛出带上游工具名的错误，不返回空壳对象。
- 搜索中的任何上游失败都返回 `{ok:false, latencyMs, error:{kind:"api", message}}`。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展包；`index.mjs` 为无外部依赖的 ESM 单文件。
2. 在网关中应用 `gateway.yaml` 的 `search.sources` 和 `extensions["flowwall-ai-821a312e"]` 片段。八个原生工具各自绑定独立实例，全部列在扩展的 `mcp_sources` 中。
3. 在网关运行环境中设置 `FLOWWALL_MCP_AUTHORIZATION`，值为完整的 `Authorization` 头内容，例如 `Bearer <FlowWall API Key>`。密钥格式文档描述为 `fwk_` 前缀的可撤销作用域 API Key，可在 FlowWall 的 MCP/开发者页面创建。
4. 不需要 npm 包、不需要本地启动命令，也没有额外 Python 依赖。

## 凭据要求与可用条件

- 上游是远端 MCP，文档声明支持交互式 OAuth 2.1 或可选的 Bearer API Key。本网关片段通过 `Authorization: env:FLOWWALL_MCP_AUTHORIZATION` 注入凭据，因此实际部署需要提供有效的 Bearer 头；交互式 OAuth 流程未由本适配器实现。
- 文档中的验证步骤是在认证之后调用只读工具，因此本适配器没有把任何端点宣传为“无凭据可读”。`audio=voices:public` 是公共声音目录，但仍需先通过上游认证。
- `audio=voices:mine`、`workflow@flow=...` 以及搜索中的 `list_flows` 依赖账号身份；没有凭据或账号无权访问时会映射为 `OBJECT_AUTH_REQUIRED` 或其他上游错误。
- 不要提交真实密钥；`FLOWWALL_MCP_AUTHORIZATION` 只应放在部署环境或密钥管理器中。

## 未实测情况

- 本次没有可用的 FlowWall 凭据，未实际连接 `https://www.flowwall.ai/api/mcp`，所有远端调用和示例均未做在线冒烟测试。
- 上游摘录未给出完整工具 JSON Schema，因此以下假设需在有凭据时验证：`get_skill` 使用 `skill_id` 参数、`list_flows` 可用空参数调用、`list_tts_voices`/`list_my_voices` 可用空参数列出目录。
- 上游响应的包装字段可能随版本变化；适配器已兼容 `structuredContent`、文本 JSON、`data` 包装及常见数组字段名，但真实字段名尚未用实际响应核对。
- 搜索目前没有实现游标翻页，只返回一次召回的去重候选；文档也未给出上述只读列表工具的稳定翻页契约。
- FlowWall 的 OAuth 交互认证、私有声音的实际前缀规则、以及不同账号下 `list_flows` 的返回字段需要在部署环境中确认。
