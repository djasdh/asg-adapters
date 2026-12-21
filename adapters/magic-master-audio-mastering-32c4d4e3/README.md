# magic-master-audio-mastering-32c4d4e3

Magic Master 音频母带服务的只读 ASG 适配器。它只暴露业务对象读取和预设搜索，不把上游工具逐个包装成业务能力，也不执行任何会创建母带任务、消耗 Token 或触发付款的调用。

## 业务能力

| 业务输入 | 输出 | 上游工具 | 必要转换 |
|---|---|---|---|
| `magic-master-audio-mastering-32c4d4e3@presets=all` | `type: "presets"`，`data.items` 为 `preset` 引用记录数组 | `list_presets` | 从响应中提取预设数组，为每项提取预设键并生成 `preset=<key>` 引用；不翻页 |
| `magic-master-audio-mastering-32c4d4e3@preset=<key>` | `type: "preset"`，`data` 为该预设的完整上游记录，`links.catalog` 指向全部预设 | `list_presets` | 读取完整预设列表后按预设键精确匹配，忽略大小写；找不到直接报错，不取近似匹配的首项 |
| `magic-master-audio-mastering-32c4d4e3@pricing=current` | `type: "pricing"`，`data` 为 `get_pricing` 返回内容 | `get_pricing` | 无参数调用，直接返回结构化结果；若上游只返回纯文本则包装为 `{ value: "..." }` |
| `magic-master-audio-mastering-32c4d4e3@service-info=current` | `type: "service-info"`，`data` 为 `get_service_info` 返回内容 | `get_service_info` | 无参数调用，直接返回结构化结果；纯文本同样包装为 `{ value: "..." }` |
| `magic-master-audio-mastering-32c4d4e3@limits=current` | `type: "limits"`，`data` 为 `check_limits` 返回内容 | `check_limits` | 无参数调用，直接返回当前调用环境的额度与限制；纯文本包装为 `{ value: "..." }` |
| 搜索查询，例如 `podcast`、`edm`、`-14 LUFS` | 候选数组，每项为 `{ ref, text }`，`ref` 指向单个 `preset` | `list_presets` | 对预设记录做不区分大小写的分词 AND 过滤，最多返回 `recallLimit` 条，默认 10 条、上限 50 条 |

### 地址与引用

- 单个预设：`magic-master-audio-mastering-32c4d4e3@preset=<key>`，例如 `standard`、`podcast`、`edm`。
- 预设集合：`magic-master-audio-mastering-32c4d4e3@presets=all`。
- 价格：`magic-master-audio-mastering-32c4d4e3@pricing=current`。
- 服务说明：`magic-master-audio-mastering-32c4d4e3@service-info=current`。
- 额度限制：`magic-master-audio-mastering-32c4d4e3@limits=current`。

所有引用都可以冷启动读取，不依赖之前的搜索结果、会话状态或上游工具列表。单个预设的读取会先调用 `list_presets` 做精确键匹配，这是完成该对象读取所必需的内部定位步骤，调用者不需要自己先取预设列表。

## 上游工具与解析

只使用以下四个免费只读工具：

- `list_presets`：获取全部母带预设及精确键。
- `get_pricing`：读取当前 Token 套餐和价格。
- `get_service_info`：读取服务能力、免费范围和规则入口。
- `check_limits`：读取当前调用环境的余额、免费额度、上传上限和 PRO 模块可用性。

解析顺序为：优先使用 MCP 响应的 `structuredContent`；否则拼接文本内容并尝试 `JSON.parse`。`isError` 响应会转换为异常，401、403、OAuth、API Key 等错误映射为 `OBJECT_AUTH_REQUIRED`，明确的未找到错误映射为 `OBJECT_NOT_FOUND`，其余映射为 `OBJECT_UPSTREAM_ERROR`。

`list_presets` 的数组位置按 `presets`、`items`、`data`、`result` 逐层查找。预设键按 `key`、`preset`、`id`、`slug`、`name` 的顺序提取。这是为了适配上游可能使用的响应包裹和字段命名，不改变上游数据内容。如果无法识别数组或无法提取可定位的预设键，适配器会报错，而不是生成不可解析的引用。

预设搜索只过滤 `list_presets` 返回的记录，不创建或修改任何上游状态。

## 未实现的业务能力

以下上游工具未暴露为对象或搜索能力：

- `master_track`、`batch_master`、`preview_styles`、`clean_ai_trace`、`create_topup_link`：会创建任务、消耗额度或准备付款链接，不属于只读对象读取。
- `get_job`：虽然可读取任务状态，但任务 ID 只能由上述创建类工具获得，材料中没有可直接读取的合法任务 ID 示例，因此不伪造任务引用。
- `analyze_track`：是免费分析工具，但需要调用者提供音频 URL；材料中没有可验证的公开音频示例地址，因此没有把它声明为带示例的对象。后续如能确认真实可用的音频地址，可再增加对应的只读分析对象。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml`、`README.md` 放入扩展包目录。
2. 网关按 `asg-extension.json` 的 `entry` 加载 `index.mjs`，并按 `gateway.yaml` 注册四个私有 MCP 来源。
3. 运行环境需要能够通过 HTTPS 访问 `https://magicmaster.pro/mcp`。
4. 适配器没有 npm 依赖，不需要额外安装包。

`gateway.yaml` 中的 `extensions` 键与 manifest 的 `adapterId` 完全一致，`mcp_sources` 只引用本扩展的私有来源。每个原生工具单独绑定，且全部标记为 `adapter_only: true`。

## 凭据要求

- 本适配器使用的 `list_presets`、`get_pricing`、`get_service_info`、`check_limits` 按上游 README 属于无需账号的免费工具，因此网关配置使用匿名端点 `https://magicmaster.pro/mcp`，不设置 API Key 或 OAuth。
- 上游的付费工具需要 `X-API-Key`，OAuth 端点用于不支持自定义请求头的客户端；本适配器不调用付费工具，也不使用 OAuth 端点。
- 如果上游未来对这些免费工具要求鉴权，读取会返回 `OBJECT_AUTH_REQUIRED`。此时需要在网关层为来源增加认证配置，但不要把真实密钥写入仓库或 README。
- `limits=current` 的返回值与调用环境有关；匿名调用通常反映访客额度，不能当作某个付费账号的余额。

## 错误处理

- `OBJECT_INVALID_REF`：地址格式未知、预设键为空或 URL 编码无效。
- `OBJECT_NOT_FOUND`：指定预设键在 `list_presets` 中不存在，或上游明确返回未找到。
- `OBJECT_AUTH_REQUIRED`：上游返回 401、403、OAuth 或 API Key 相关错误。
- `OBJECT_UPSTREAM_ERROR`：上游 `isError` 的其他错误。
- 搜索失败返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

## 未实测情况

- 本适配器编写时没有执行实时上游调用，所有示例地址均来自上游 README 中列出的免费工具和预设键示例，尚未在运行环境中逐一验证。
- `list_presets` 的真实 JSON 包裹结构、预设键字段名以及 `get_pricing`、`get_service_info`、`check_limits` 的完整字段未在材料中给出，代码采用兼容性解析；如果实际响应与预期结构不同，可能报“未找到预设数组”或字段缺失错误。
- 上游可能对匿名调用施加 IP 频率限制或调整免费工具范围，部署后应以实际调用结果为准。
- 搜索只对预设记录做文本包含匹配，不解析 LUFS 数值大小，也不做语义排序；排序保持上游返回顺序。
