# VibeTool AI Audio Generator 只读适配器

## 上游与地址

- 上游：VibeTool AI Audio Generator API（MCP 服务）
- MCP 地址：`https://app.vibetool.org/mcp/audio`
- 传输：Streamable HTTP
- 仓库：`https://github.com/Vibe-Tool-Org/vibetool-audio-api-skill`
- 适配器 ID：`vibetool-ai-audio-generator-55010c81`

上游文档列出的工具为 `get_account_status`、`list_speech_models`、`list_voices`、`list_voice_categories`、`list_my_voice_clones`、`synthesize_speech`、`list_my_audio`。

## 对象与能力

所有对象都需要有效的 VibeTool API Key 和可用套餐。上游没有无需凭据的公开读取接口，因此没有免登录示例。

- `vibetool-ai-audio-generator-55010c81@api=status`：调用 `get_account_status`，返回账号状态、套餐和密钥限额原始对象。
- `vibetool-ai-audio-generator-55010c81@audio=library`：调用 `list_my_audio`，把返回列表封装为 `data.items`。
- `vibetool-ai-audio-generator-55010c81@voice=all`：调用 `list_voices`，把返回列表封装为 `data.items`。
- `vibetool-ai-audio-generator-55010c81@speech-model=all`：调用 `list_speech_models`，把返回列表封装为 `data.items`。
- `vibetool-ai-audio-generator-55010c81@voice-category=all`：调用 `list_voice_categories`，把返回列表封装为 `data.items`。
- `vibetool-ai-audio-generator-55010c81@voice-clone=mine`：调用 `list_my_voice_clones`，把返回列表封装为 `data.items`。

这些地址都是聚合视图，不猜测单条语音、模型、分类或克隆语音的 ID。上游没有提供按 ID 获取单条记录的读取工具，因此不生成单条记录地址。`audio=library` 返回的是单次列表调用得到的内容；若上游实际分页，本适配器不会继续翻页。

## 搜索

搜索引擎 ID 为 `gateway.search:vibetool-ai-audio-generator-55010c81`。它读取 `list_voices` 和 `list_speech_models`，把条目序列化为单行文本，再按查询词做不区分大小写的子串匹配。查询词之间以空格分隔时要求全部命中。结果数受 `options.recallLimit` 控制，默认 10，最多 50。

搜索结果中的 `ref` 指向对应的聚合对象 `voice=all` 或 `speech-model=all`，因此多条命中可能共享同一个可解析地址；命中的具体条目信息在结果文本中。该搜索不向上游发送查询参数，也不调用 `synthesize_speech`。

## 部署与凭据

1. 在 `https://app.vibetool.org/dashboard/ai-audio-generator-api` 的 **API keys & usage** 页生成 API Key。Key 以 `vt_` 开头，只显示一次。
2. 确认账号有可用套餐。
3. 为网关进程设置环境变量 `VIBETOOL_API_KEY`。网关会把该变量的值原样放进 HTTP 头 `Authorization`，所以变量值应为完整的 `Bearer vt_...`，而不只是 `vt_...`。
4. 合并 `gateway.yaml` 片段。六个原生读取工具各自绑定一个 `adapter_only` MCP 实例，全部使用同一个远端地址和 `env:VIBETOOL_API_KEY` 占位符。片段中不包含实际凭据。
5. 以网关约定的方式加载扩展和 `index.mjs`。`synthesize_speech` 会生成语音并可能消耗额度，属于写操作，未绑定也未调用。

## 未实测与已知限制

- 本适配器依据提供的仓库 README、服务清单和工具名称编写，未携带真实 API Key，未联网实测任何工具调用。
- 提供的材料没有给出各工具的输入输出 JSON Schema。实现假设这些列表工具和状态工具可以用空参数 `{}` 调用；如果上游要求必填参数，调用会返回错误而不是伪造结果。
- 列表提取兼容数组本身、常见列表字段以及 `data`、`result`、`payload` 包装；若实际响应结构不在兼容范围内，会抛出 `OBJECT_UNAVAILABLE`。
- 上游返回 401、403、缺少或无效密钥、套餐不可用等错误时，映射为 `OBJECT_AUTH_REQUIRED`；其他上游错误或非 JSON 响应映射为 `OBJECT_UNAVAILABLE`。
- 搜索质量取决于上游字段是否包含可匹配的文本，例如语音名称、语言、性别或模型名称；它不做语义理解。
- 创建、删除、密钥管理、计费和套餐变更均不在本适配器范围内。
