# DocuDetect ASG 适配器（docudetect-3e147800）

本适配器把 DocuDetect 文档账户中的只读信息暴露为业务对象：`document`（PDF 文档）和 `template`（可复用的 PDF 表单/母版）。它只读取上游，不执行上传、保存字段、填写、发送、提醒、取消、重开、归档或删除。

- 上游：`https://docudetect.com/mcp`（Streamable HTTP）
- 适配器 ID：`docudetect-3e147800`
- 平台身份：DocuDetect（Media Save LLC）
- 搜索身份：`gateway.search:docudetect-3e147800`，`engine.name` 为 `docudetect-3e147800`
- 唯一绑定的上游原生工具：`read_documents`

## 业务输入与输出

### 搜索

外部能力只有搜索与对象读取。搜索入口导出 `engine`：

- 输入：`query` 字符串；`options.recallLimit` 控制返回数量（默认 20，上限 50）；`options.signal` 用于取消。
- 输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`
- `text` 为单行摘要，包含对象类型、标题和可用的状态字段。
- 失败输出：`{ ok: false, latencyMs, error: { kind: "api", message } }`
- 搜索读取账户中的文档列表和模板列表，并按标题、状态、文件夹名及上游标识做本地文本筛选；不修改上游数据。

### 对象读取

`resolve(address, { signal }, ctx)` 接收去掉适配器前缀后的地址，返回：

```js
{ type: 'document' | 'template', data: /* 上游对象，保留原始字段 */ }
```

支持两种定位方式：

- `document=id:<documentId>`：直接按上游文档标识读取。
- `document=title:<urlencoded exact title>`：先列出文档，只在标题精确且唯一匹配时再按标识读取。
- `template=id:<templateId>`：直接按上游模板标识读取。
- `template=title:<urlencoded exact title>`：先列出模板，只在标题精确且唯一匹配时读取。

`id` 引用由搜索在读取真实上游列表后生成，调用者不需要先取内部 ID 再拼参数。`title` 方式遇到重名会停止并抛出错误，不会擅自取第一项。

错误码约定：

- `OBJECT_INVALID_REF`：地址格式、编码或唯一性不满足要求。
- `OBJECT_NOT_FOUND`：标题未匹配到对象，或上游明确返回不存在。
- `OBJECT_AUTH_REQUIRED`：上游返回授权、登录、OAuth 或令牌相关错误。
- 其他上游失败抛普通错误；上游工具错误不会被当作对象数据返回。

示例地址（标题来自上游仓库的评审用例，未必存在于每个账户）：

- `docudetect-3e147800@document=title:Sample%20Showing%20Instructions`
- `docudetect-3e147800@document=title:Seller%20disclosure%20(no%20fields)`
- `docudetect-3e147800@template=title:Sample%20Listing%20Agreement`

## 上游工具与中间转换

仅调用 `read_documents` 的只读 action：

| 业务场景 | 上游调用 | 说明 |
| --- | --- | --- |
| 文档搜索 | `read_documents` `{ action: "list" }` | 读取文档列表后在适配器内筛选 |
| 模板搜索 | `read_documents` `{ action: "list_templates" }` | 模板能力不可用时搜索仍返回文档候选 |
| 读取文档 | `read_documents` `{ action: "get", documentId }` | 返回 `document` 对象 |
| 读取模板 | `read_documents` `{ action: "get_template", templateId }` | 返回 `template` 对象 |

中间转换全部由 `index.mjs` 完成：

1. 从 `structuredContent` 或 `content[*].text` 中的 JSON 解析响应；空响应或非 JSON 抛错。
2. 检查 `isError` 和业务层 `ok: false`，识别授权错误、未找到错误并抛出。
3. 从常见容器字段（如 `documents`、`templates`、`items`、`results`、`data`）中提取列表或对象。
4. 列表项必须同时具有标识和标题才生成搜索候选；搜索候选的 `ref` 使用真实上游标识。
5. `title:` 引用通过列表精确匹配转换为内部标识；匹配不唯一则停止。
6. 返回对象前验证标识存在，避免把错误消息或空壳当作业务对象。

## 部署与凭据要求

将四个文件放入 ASG 扩展包目录，确保 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和 `README.md` 文件名一致。`gateway.yaml` 只绑定私有原生工具 `read_documents`，并放在 `search.sources` 中供 `extensions.docudetect-3e147800.mcp_sources` 引用。

凭据要求：

- DocuDetect 需要真实账户和浏览器 OAuth 2.1（PKCE）登录，没有 API Key。公开文档给出的 MCP 资源为 `https://docudetect.com/mcp`，授权服务器基址为 `https://docudetect.com/api/auth`。
- 只读适配器最低需要 `documents:read` 权限；上游文档还列出 `documents:write` 与 `documents:send`，本适配器不会使用写和发送能力。
- 访问令牌约一小时有效，连接期间需要刷新。`gateway.yaml` 按本契约给出的远端静态头部形式，使用 `env:DOCUDETECT_AUTHORIZATION` 占位。部署时必须把该环境变量设为完整的 `Authorization` 头值（即 `Bearer <有效的 OAuth 访问令牌>`），或改由网关的 OAuth 令牌注入机制提供；仓库和适配器中不包含任何实际凭据。
- 如果部署环境无法自动刷新令牌，调用会在令牌过期后失败并返回授权相关错误，需要重新登录或刷新令牌。

## 未实测与已知假设

- 作者环境中没有 DocuDetect 账户、OAuth 令牌或可用的已授权连接，因此未对真实 MCP 端点执行实测；以上实现来自仓库文档与 `SKILL.md` 的接口描述。
- 上游没有无凭据可读的公开动态数据；所有读取都需要登录后的账户授权，因此无法提供匿名可成功的示例。
- action 名称（`list`、`get`、`list_templates`、`get_template`）以及参数名 `documentId`、`templateId` 来自上游文档描述；实际工具 Schema 若使用不同参数名或响应容器，需要按真实 Schema 调整。
- 列表响应字段按 `documents`、`templates`、`items`、`results`、`data` 等常见容器做兼容提取；没有对上游分页做额外预取，搜索结果受上游单次 `list` 返回范围限制。
- 标题示例取自上游仓库的评审用例；如果当前账户没有对应标题，`title:` 示例会返回 `OBJECT_NOT_FOUND`，应改用搜索返回的 `id:` 引用。
- 适配器只实现只读文档与模板；DocuDetect 的文件夹、联系人、待签署文档、字段预览、检测任务以及所有写入/发送类工具未作为业务能力暴露。上游元数据中的 `music-track`、`place` 与本服务无证据关联，未实现。
