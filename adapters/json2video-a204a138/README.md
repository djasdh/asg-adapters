# JSON2Video 只读适配器（json2video-a204a138）

## 定位

本适配器只暴露能从所给上游材料中确认参数形态的只读业务视图：当前账户、模板列表、最近渲染列表。不执行渲染、保存、上传、删除、估算或预览，也不把上游工具逐个照搬为业务能力。

当前不提供搜索能力：材料没有给出上游搜索工具，也没有给出模板或渲染列表的查询、筛选、分页参数 Schema，因此没有声明 `provides:["search"]`、`search_engines` 或导出 `engine`。

## 业务输入

地址由网关按首个 `@` 分发，适配器内地址如下：

| 地址 | 业务含义 | 上游 MCP 工具 | 调用参数 |
|---|---|---|---|
| `json2video-a204a138@account=current` | 当前账户信息及剩余额度 | `get_account` | `{}` |
| `json2video-a204a138@templates=featured` | 公开模板库列表 | `list_featured_templates` | `{}` |
| `json2video-a204a138@templates=mine` | 当前账户模板列表 | `list_templates` | `{}` |
| `json2video-a204a138@renders=recent` | 当前账户最近渲染记录 | `list_recent_renders` | `{}` |

这些地址均可直接冷启动读取，不依赖先前的搜索、工具列表或会话上下文。上述四个上游工具的说明均未要求业务标识参数；适配器只发送空参数对象，不猜测内部 ID 或额外参数。未知地址抛出 `OBJECT_INVALID_REF`。

## 业务输出

`resolve` 返回 `{ type, data, links }`：

- `account=current`：`type` 为 `account`，`data` 为 `get_account` 返回的 JSON 对象。
- `templates=featured` 或 `templates=mine`：`type` 为 `template`。`data` 保留上游对象字段，并补充 `scope`、`count`、`items`；若上游直接返回数组，则 `data` 为 `{scope,count,items}`。
- `renders=recent`：`type` 为 `video`。`data` 同上，`scope` 为 `recent`，`items` 为最近渲染记录数组。

`links` 只提供其他可解析地址，不预取关联对象：

- 账户 → 账户模板、最近渲染；
- 模板 → 当前账户、最近渲染；
- 渲染 → 当前账户、当前账户模板。

模板与渲染列表按上游一次返回的内容原样作为快照读取，不提供单项地址，因为材料没有给出 `get_template`、`check_status` 等工具的参数 Schema，无法可靠实现按模板 ID 或项目 ID 的冷启动读取。列表行因此内嵌在对应对象的 `data.items` 中，不生成不可解析的逐行引用。

## 必要的中间转换

1. `index.mjs` 把固定地址映射为上游工具名和空参数对象，再调用 `ctx.mcp.call`。
2. 优先读取 MCP 响应的 `structuredContent`；缺失时读取 `content` 中的文本并尝试 `JSON.parse`，解析失败则抛出 `OBJECT_UPSTREAM_ERROR`。
3. 上游 `isError` 或调用异常时转换为适配器错误；错误文本命中认证、API Key、令牌、401 等关键词时使用 `OBJECT_AUTH_REQUIRED`，其余使用 `OBJECT_UPSTREAM_ERROR`。
4. 列表响应支持直接数组，或从 `items`、`data`、`list`、`results`、`templates`、`renders`、`movies` 中提取第一个数组字段；找不到数组时抛错，不把空壳当数据。
5. 账户响应必须是 JSON 对象，否则抛错。

## 部署与凭据

`gateway.yaml` 为四个原生工具各绑定一个 `adapter_only` 实例，全部列入扩展 `json2video-a204a138` 的 `mcp_sources`。固定使用 npm 包 `@json2video/cli@1.1.8`，通过 stdio 启动 `json2video mcp run`。

运行环境必须提供 `JSON2VIDEO_API_KEY`，YAML 中仅写 `env:JSON2VIDEO_API_KEY` 占位，不包含任何实际凭据。材料中的远程地址 `https://mcp.json2video.com/mcp` 可以改用 OAuth 或 Bearer API Key 连接，但本包采用文档明确给出环境变量要求的本地 stdio 方式。

材料显示本地 MCP 服务必须配置该 API Key；远程服务也要求登录或发送 API Key。因此即使是公开模板库 `templates=featured`，也没有已证实的无凭据调用示例。

## 未实测与限制

- 未在本次交付中联网或使用真实 API Key 实测；`get_account`、`list_featured_templates`、`list_templates`、`list_recent_renders` 的无参可调用性来自材料中的工具说明，未取得完整输入 Schema。
- 上游真实响应可能把列表放在材料未展示的字段中；当前转换只识别已列出的常见包装字段，若上游结构不同会明确报错。
- 未实现单模板读取、渲染状态查询、媒体库、图片生成、字幕读取、保存模板等能力，因为所给节选没有这些工具的参数名、必填项和响应 Schema，猜测会导致错误对象或伪造定位。
- 模板库和渲染历史是一次读取的账户级快照，不包含适配器分页；后续页、单项详情或跨对象组合应由上游新增可证实能力后再扩展，或由 Agent 基于已返回的 `data.items` 在 Python 中处理。
- 渲染结果文件有保留期限：材料说明渲染影片约 7 天、reel 约 30 天；本适配器不负责下载或续期。
