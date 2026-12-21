# lexgit-cb46f465 — LexGit 法律与引用适配器

## 身份与平台

- 适配器 ID：`lexgit-cb46f465`（manifest 的 `id` 与 gateway 的 `extensions` 键保持原样一致）。
- 平台：`mcp`。运行时只通过 `ctx.mcp.call` 只读访问远端 Streamable HTTP MCP 服务 `https://app.lexgit.fr/mcp`。
- 业务对象类型：`law`（法律文本）与 `citation`（法律引用/关系）。两者对外地址由本适配器定义，与上游工具名、内部参数名相互独立。

## 业务输入与输出

### 搜索

- 业务输入：自然语言关键词 `query`；`options.recallLimit` 控制期望召回数，缺省 10，最大 100。
- 业务输出：
  - 成功：`{ ok: true, latencyMs, results: [{ ref, text }] }`，每个 `ref` 形如 `lexgit-cb46f465@law=<document_id>`，`text` 为单行标题与必要的业务元数据，可直接用于后续 `resolve`。
  - 失败：`{ ok: false, latencyMs, error: { kind: 'api', message } }`，包含空查询、上游非结构化响应、上游鉴权或网络错误等。
- 搜索不返回内部数据库主键，也不预取任何候选的正文或关联引用。

### law 对象

- 地址格式：`lexgit-cb46f465@law=<document_id>`，例如 `lexgit-cb46f465@law=lg:fr:code-civil`（仓库文档中的 Code civil 规范文档 ID）。
- 业务输入：`resolve("law=<document_id>", opts, ctx)`，`ctx` 由平台注入；地址也兼容带 `lexgit-cb46f465@` 前缀的完整写法。
- 业务输出：`{ type: 'law', data }`，`data` 为上游 `get_law` 返回的法律对象（保留上游原字段，不做事实改写）。要求至少包含一个标识字段（如 `id`、`law_id`、`document_id`、`official_identifier`、`upstream_id` 或 `eli`）以及至少一个业务信息字段（如 `title`、`name`、`jurisdiction`、`document_type`、`content`、`versions` 或 `articles`）。
- 关联对象通过 `links.law`/`links.citation` 命名空间表达，当前仅采用上游直接返回的对象字段，不预取其他对象。

### citation 对象

- 地址格式：`lexgit-cb46f465@citation=<citation_id>`，示例 `lexgit-cb46f465@citation=rel:1`。`rel:<主键>` 来源于仓库 `app/exports/service.py` 导出的关系记录 ID 记法。
- 业务输入：`resolve("citation=<citation_id>", opts, ctx)`。
- 业务输出：`{ type: 'citation', data }`，`data` 为上游 `get_citation` 返回的引用记录。要求其为对象且含有可识别引用记录的字段（如 `id`、`citation_id`、`relationship_type`、`from_*`、`to_*`、`to_key`、`target`、`source` 之一）。

## 上游工具及转换

本适配器仅使用三个只读上游工具，不把上游的文档树、快照、导出等逐个工具搬成业务能力：

| 适配器用途 | 上游工具 | 发送参数 | 响应处理与转换 |
| --- | --- | --- | --- |
| 搜索候选 | `search_laws` | `{ query, limit }`，`query` 去除首尾空白，`limit` 由 `recallLimit` 归一化到 1–100 | 依次读取 `structuredContent` 或 `content[].text` 中的 JSON；兼容数组或 `results`/`items`/`laws`/`documents`/`hits`/`candidates`/嵌套 `data` 数组；将每条带 `id`/`law_id`/`document_id`/`documentId`/`upstream_id` 的候选转换为单行 `text` 及可冷启动访问的 `law` ref；无法识别的响应报错而不是伪造候选 |
| 读取法律 | `get_law` | `{ law_id: <document_id> }` | 解包 `law`/`item`/`result`/`data` 包装层；校验对象存在标识字段与业务字段；不存在时抛出 `OBJECT_NOT_FOUND` 等带码错误 |
| 读取引用 | `get_citation` | `{ citation_id: <citation_id> }` | 解包包装层；校验对象含引用记录字段；不存在或结构异常时抛出对应错误 |

公共响应解析规则：

- 若 MCP 返回 `isError: true`，从 `content[].text` 提取错误文本，并映射为带 `code` 的错误：
  - 含 `not found`、`introuvable`、`404`、`unknown document/law/citation` 等 → `OBJECT_NOT_FOUND`；
  - 含 `auth`、`unauthorized`、`forbidden`、`401/403`、`credential/token/api key` 等 → `OBJECT_AUTH_REQUIRED`；
  - 含 `invalid`、`malformed`、`bad request`、`400`、`validation` 等 → `OBJECT_INVALID_REF`；
  - 其他 → `UPSTREAM_ERROR`。
- 地址无法解析、类型未知、ID 为空或含空白/控制字符、长度超过 500 → `OBJECT_INVALID_REF`。
- 上游返回空对象、`null` 或非对象 → `OBJECT_NOT_FOUND`；缺少必要字段 → `UPSTREAM_INVALID`。
- 不复制上游代码，不添加任何 npm/Python 依赖；`index.mjs` 为单文件 ESM。

## 部署方式

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展包目录；manifest 的入口为 `index.mjs`。
2. gateway 的 `extensions.lexgit-cb46f465.mcp_sources` 引用 `search.sources` 中三个私有 `adapter_only` 绑定：`lexgit_search_laws`、`lexgit_get_law`、`lexgit_get_citation`。
3. 上游传输使用远端 Streamable HTTP MCP，`url` 为 `https://app.lexgit.fr/mcp`，单次调用超时 30 秒；未配置任何本地进程或 npm 启动命令。
4. 搜索能力声明为 `provides: ["search"]`，manifest 的 `search_engines[0].id` 与 `index.mjs` 导出的 `engine.id` 均为 `gateway.search:lexgit-cb46f465`，`engine.group` 为 `gateway.search`，`engine.name` 为 `lexgit-cb46f465`。

## 凭据要求

- 依据所提供的服务元数据（domain 标注为 public，`remotes[0]` 为公开 HTTP 端点，未列出鉴权方案），当前不需要凭据。
- 未在 `gateway.yaml` 中写入任何实际密钥或伪造的 `env:` 占位符。
- 如果实际部署时上游启用了令牌鉴权，应在网关私有配置中为三个远端绑定增加 `transport.headers.Authorization: "env:LEXGIT_TOKEN"` 之类的环境变量占位，并由部署环境注入真实令牌；同时处理 `OBJECT_AUTH_REQUIRED` 错误。

## 未实测情况与注意事项

- 本次未联网调用 `https://app.lexgit.fr/mcp`，也未实际验证线上 MCP 的 `tools/list`、入参字段名及返回包装格式。上述工具名 `search_laws`、`get_law`、`get_citation` 及参数名 `query`/`limit`/`law_id`/`citation_id` 是依据服务描述（版本化法国、卢森堡与欧盟法律，含日期、哈希与引用）以及仓库公开的数据模型、REST Schema 和导出格式推导出的接口约定。
- 上线前必须用实际服务端的工具清单核对工具名与参数名；如果托管 MCP 的实际名称不同，需要同步修改 `gateway.yaml` 中各绑定的 `tool` 值与 `index.mjs` 中 `ctx.mcp.call` 使用的工具名和参数对象。
- `law` 示例 `lg:fr:code-civil` 来自仓库文档中的规范文档 ID；`citation` 示例 `rel:1` 采用仓库导出 NDJSON 的关系记录 ID 记法，线上数据中是否存在该具体记录、以及 `get_citation` 是否接受该字符串形式，均未实测确认。若实际实例使用不同的引用标识格式，应优先以检索结果或上游明确返回的可寻址引用为准。
- `index.mjs` 对响应做了有限宽容：支持 `structuredContent` 与 JSON 文本内容、常见数组字段名和一层包装解包；不会把纯文本、空响应或错误文本当作业务数据，也不会伪造 ID 或返回空壳数据。
- 当前适配器不预取法律树、版本、快照或引用列表，也不提供跨对象组合、筛选、分析或导出；这些工作由 Agent 在获取 `law`/`citation` 对象后自行在 Python 中完成。
