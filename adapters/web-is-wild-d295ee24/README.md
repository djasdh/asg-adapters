# Web Is Wild 适配器（web-is-wild-d295ee24）

本扩展只读访问 Web Is Wild 的远程 MCP 服务 `https://webiswild.com/mcp`，对外提供三项业务能力：一次作品搜索、一次公开作品预览读取、一次 Web Is Wild+ 构建笔记读取。平台标识与适配器标识分开：平台对象类型为 `game`、`project`，适配器 ID 为 `web-is-wild-d295ee24`，搜索运行时名称为 `web-is-wild-d295ee24`，搜索 ID 为 `gateway.search:web-is-wild-d295ee24`。

## 业务输入与输出

### 1. 搜索（search 引擎）

- 输入：`query`，去除首尾空白后长度必须为 1–300 个字符；`options.recallLimit` 控制最多返回多少条候选，默认 10，最大 20。
- 输出：成功时为 `{ok:true, latencyMs, results:[{ref, text}]}`；失败时为 `{ok:false, latencyMs, error:{kind:'api', message}}`。
- 每条候选的 `ref` 形如 `web-is-wild-d295ee24@game=<作品 id>`，`text` 是单行文本，合并标题、一句话简介和 Web Is Wild URL。
- 搜索只返回候选，不预取作品详情。

### 2. 读取公开作品（对象类型 `game`）

- 地址：`web-is-wild-d295ee24@game=<作品 id>`，例如 `web-is-wild-d295ee24@game=lune`。
- 输入：地址中的作品 id。适配器直接调用上游 `fetch`，不需要先搜索，也不依赖会话或工具列表。
- 输出：`{type:'game', data, links:{project:{ref,text}}}`。`data` 为上游 `fetch` 返回的对象；`links.project` 指向同一作品的构建笔记，不预取。
- 错误：地址格式错误抛 `OBJECT_INVALID_REF`；上游明确表示找不到时抛 `OBJECT_NOT_FOUND`；其他上游错误按读取失败抛出。

### 3. 读取构建笔记（对象类型 `project`）

- 地址：`web-is-wild-d295ee24@project=<作品 id>`，例如 `web-is-wild-d295ee24@project=lune`。
- 输入：地址中的作品 id。适配器直接调用上游 `build_notes`，不需要先搜索或读取 `game`。
- 输出：`{type:'project', data, links:{game:{ref,text}}}`。`data` 为上游 `build_notes` 返回的对象；`links.game` 指向该作品的公开预览，不预取。
- 凭据：该对象对应 Web Is Wild+ 构建笔记，需要有效的 Web Is Wild+ 登录会话或个人密钥。未认证或权限不足时抛 `OBJECT_AUTH_REQUIRED`；找不到对应作品时抛 `OBJECT_NOT_FOUND`。

## 上游工具与中间转换

| 业务能力 | 私有网关源 | 上游工具 | 上游参数 | 中间转换 |
| --- | --- | --- | --- | --- |
| 搜索 | `web_is_wild_search` | `search` | `{query}` | 校验查询长度；解析 MCP 结果；从数组或 `results`/`matches`/`projects`/`items` 中提取候选；取 `id`/`projectId`/`project_id` 作为作品 id；合并标题、简介、URL 为单行文本；按 `recallLimit` 截断 |
| 读取公开作品 | `web_is_wild_fetch` | `fetch` | `{id}` | 从 ref 解码作品 id；解析结果对象；附加指向构建笔记的 `links.project` |
| 读取构建笔记 | `web_is_wild_build_notes` | `build_notes` | `{id}` | 从 ref 解码作品 id；识别认证类错误并映射为 `OBJECT_AUTH_REQUIRED`；解析结果对象；附加指向公开预览的 `links.game` |

结果解析优先使用 `structuredContent`；没有时读取 `content` 中的文本并按 JSON 解析。上游工具错误不会被当作对象数据返回。关联对象只通过 `links` 暴露，不在读取当前对象时顺带请求。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 与 `README.md` 放入扩展目录，由 ASG 0.6.2 网关加载。
2. `gateway.yaml` 已在 `search.sources` 中为 `search`、`fetch`、`build_notes` 分别声明独立的 `adapter_only` MCP 源，全部使用远程 Streamable HTTP 地址 `https://webiswild.com/mcp`。
3. `extensions.web-is-wild-d295ee24.mcp_sources` 列出这三个私有源，键名与 manifest 的适配器 ID 完全一致。
4. 运行环境需支持 ESM 和 `fetch`/`URL` 等标准能力；扩展自身不引入依赖，也不读写本地文件。

## 凭据要求

- `search` 与 `fetch` 是 Web Is Wild 的免费只读工具，不需要账号或 API 密钥，可直接冷启动。
- `build_notes` 属于 Web Is Wild+，需要登录。上游说明支持通过 MCP OAuth 或 Web Is Wild 图书馆提供的个人密钥认证。
- 示例 `gateway.yaml` 不包含任何凭据或认证请求头，因此未配置认证时 `project` 对象会返回 `OBJECT_AUTH_REQUIRED`。需要该能力时，部署方应按上游实际支持的 OAuth 或个人密钥方式为同一远程 MCP 源配置认证，并只通过网关的 `env:变量名` 占位注入密钥，不要把实际凭据写入文件。
- 上游有请求频率限制；触发限制时应等待后重试。

## 未实测情况

- 本包未对线上服务发起真实调用，未验证实际响应 JSON 的精确字段名。搜索候选字段（`id`、`title`、`sentence`/`summary`/`description`、`url` 等）是依据上游 README 的文字描述做的兼容性解析；若线上字段不同，可能需要调整解析逻辑。
- `fetch` 与 `build_notes` 的返回结构未提供 Schema，当前实现只验证其结果为对象并原样放入 `data`，不保证其中每个业务字段都存在。
- 示例地址使用公开页面中的作品 slug `lune`，并假定它同时可作为 `fetch` 与 `build_notes` 的作品 id；该假定需在有凭据或无凭据的真实调用中确认。
- `build_notes` 的认证错误文本未实测，当前通过常见认证关键词识别并映射为 `OBJECT_AUTH_REQUIRED`；其他错误文本会按普通读取失败处理。
