# lexar-f1fc411a

## 身份与范围

- **adapterId**：`lexar-f1fc411a`
- **适配器身份**：ASG 侧单源适配器，对外只提供搜索与三类业务对象：`citation`、`law`、`regulation`。
- **上游平台**：Lexar，远程 MCP 端点 `https://lexar-api.publifye.com/mcp`，传输方式为 Streamable HTTP，需要 OAuth 2.1 + PKCE（S256），并支持开放 DCR。
- **业务边界**：只读取上游的搜索、条文/文档读取能力；不把 `resolve`、`outline`、`connections`、`status`、`terms` 等工具逐个暴露为独立业务能力，也不预取目录、交叉引用、状态或预备立法资料。跨对象组合、筛选、比较和分析由 Agent 在 Python 中完成。

## 业务输入与输出

### 1. 搜索

- **输入**：搜索查询 `query`；召回数量 `recallLimit`。查询为挪威语法律文本时效果最好。
- **上游**：调用 Lexar MCP 的 `search`，参数为 `{ query, max_bytes: 49152 }`，使用紧凑命中结果。
- **中间转换**：从上游返回数组中取带 `citation` 的命中，优先读取 `hits`，并兼容 `results`、`items`、`blocks`、`provisions`。按引用地址去重，只保留前 `recallLimit` 条，最多返回 50 条。
- **输出**：单行候选数组。每条候选包含：
  - `ref`：可直接冷启动读取的 `lexar-f1fc411a@citation=...` 地址；
  - `text`：由引用、标题或短标题、标题路径、摘录和在效力标记组成的一行文本，换行已折叠。
- **错误**：上游读取失败、查询为空或过长时返回 `{ ok: false, latencyMs, error: { kind: 'api', message: '失败原因' } }`。

### 2. 引用/条款对象 `citation`

- **输入地址**：`lexar-f1fc411a@citation=<Lovdata citation>`，可选附加 `&cursor=<分页游标>`。调用者不需要先取得内部节点 ID。
- **上游**：调用 `read`，参数为 `{ id: citation, view: 'paragraphs', max_bytes: 49152 }`；续页时附加 `cursor`。
- **输出**：`{ type: 'citation', data }`，`data` 为上游读取结果，保留精确条文分段、字节偏移及 ledd 等信息。
- **关系链接**：
  - 若引用可解析为 `NL/lov/...` 或 `NL/forskrift/...` 文档，则提供 `links.law` 或 `links.regulation`，指向所属法律或中央法规的 `law`/`regulation` 对象地址；
  - 若上游返回后续游标，则提供 `links.next`，指向同一引用的下一页。游标字段兼容 `next_cursor`、`nextCursor`、`cursor`。
- **示例**：`lexar-f1fc411a@citation=NL/lov/2005-06-17-62/§15-7`。
- **错误**：非法地址抛 `OBJECT_INVALID_REF`；未找到抛 `OBJECT_NOT_FOUND`；需要授权抛 `OBJECT_AUTH_REQUIRED`；其他读取失败抛 `OBJECT_READ_FAILED`。

### 3. 法律对象 `law`

- **输入地址**：`lexar-f1fc411a@law=<document_id>`，其中文档 ID 必须是 `NL/lov/YYYY-MM-DD-N` 形式。
- **上游**：调用 `read`，参数为 `{ id: document_id, view: 'metadata', max_bytes: 49152 }`。
- **输出**：`{ type: 'law', data }`，`data` 为上游返回的文档元数据。不额外调用 `outline`、`connections` 或 `status`。
- **示例**：`lexar-f1fc411a@law=NL/lov/2005-06-17-62`。
- **错误**：非法文档地址抛 `OBJECT_INVALID_REF`；不存在、未授权或读取失败按 `OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`、`OBJECT_READ_FAILED` 处理。

### 4. 中央法规对象 `regulation`

- **输入地址**：`lexar-f1fc411a@regulation=<document_id>`，其中文档 ID 必须是 `NL/forskrift/YYYY-MM-DD-N` 形式。
- **上游**：调用 `read`，参数为 `{ id: document_id, view: 'metadata', max_bytes: 49152 }`。
- **输出**：`{ type: 'regulation', data }`，`data` 为上游返回的文档元数据。不预取目录或其他关联对象。
- **示例**：`lexar-f1fc411a@regulation=NL/forskrift/2011-12-06-1357`。
- **错误**：同 `law`；文档前缀与对象类型不符时直接拒绝为 `OBJECT_INVALID_REF`。

## 上游工具绑定与必要转换

| gateway 绑定名 | 上游工具 | 使用位置 | 转换说明 |
|---|---|---|---|
| `lexar_f1fc411a_search` | `search` | 搜索运行时 | 传入单条 `query` 与响应字节预算；提取命中数组，把每条 `citation` 转为可寻址的 `citation` 引用，生成单行文本。 |
| `lexar_f1fc411a_read` | `read` | `citation`、`law`、`regulation` | `citation` 使用 `view=paragraphs` 读取条文并可续页；`law`/`regulation` 使用 `view=metadata` 只读文档元数据。 |

未绑定且未使用上游工具：`resolve`、`outline`、`connections`、`status`、`terms`。

错误映射依据上游 MCP 的错误文本进行：包含未授权、禁止访问、令牌或登录提示时映射为 `OBJECT_AUTH_REQUIRED`；包含未找到、未知 ID、无法解析等提示时映射为 `OBJECT_NOT_FOUND`；其余对象读取错误映射为 `OBJECT_READ_FAILED`。搜索侧统一返回 `{ ok: false, error: { kind: 'api', message } }`。

## 部署

将本扩展包的四个文件按平台约定部署，`asg-extension.json` 中 `entry` 指向 `index.mjs`。`gateway.yaml` 已给出完整片段：

- 两个原生工具分别绑定为 `search.sources.lexar_f1fc411a_search` 和 `search.sources.lexar_f1fc411a_read`；
- 两者均为 `adapter_only: true`，只供本适配器内部调用；
- 上游使用远程 HTTP 传输，端点为 `https://lexar-api.publifye.com/mcp`；
- `extensions` 键严格使用 manifest 的 `adapterId`：`lexar-f1fc411a`；
- `mcp_sources` 列出这两个绑定，无重复且均属于 `search.sources`。

## 凭据要求

Lexar 端点要求登录授权，不能匿名读取。网关配置通过静态请求头占位：

```yaml
Authorization: "env:LEXAR_AUTHORIZATION"
```

部署时需在运行环境中设置 `LEXAR_AUTHORIZATION`，其值为完整的 HTTP `Authorization` 请求头值，例如 `Bearer <access_token>`。访问令牌应通过 Lexar 的 OAuth 2.1 + PKCE（S256）流程在网关外部取得；仓库与配置中不得写入实际令牌。静态请求头方案不会自动刷新令牌，令牌过期后需要更新环境变量并重新加载或重启网关。未设置或无效时，上游调用会失败并映射为授权相关错误。

## 未实测情况

本次交付未使用真实 Lexar OAuth 凭据进行在线调用实测，因此以下内容需在部署并配置有效令牌后核验：

1. `search` 返回数组的实际字段名是否为 `hits`；实现已兼容 `results`、`items`、`blocks`、`provisions`。
2. `read` 续页游标的实际字段名是否为 `next_cursor`；实现已兼容 `nextCursor` 和 `cursor`。
3. `read` 的 `view=paragraphs` 与 `view=metadata` 返回体的具体字段结构；适配器原样保留 `data`，未假设内部字段。
4. 上游 `search` 的命中是否全部是可被 `read` 直接接受的引用；若某类命中需要额外解析，应在实测后补充转换。
5. `regulation` 示例使用中央法规的 Lovdata 文档 ID 形式 `NL/forskrift/2011-12-06-1357`；该具体示例未在本次节选材料中单独列出，部署后应直接读取确认。若上游返回不存在，会按 `OBJECT_NOT_FOUND` 报错，而不是返回空壳数据。
6. 授权失败可能由网关传输层先行拦截；此时错误格式取决于网关，未必经过本适配器的错误映射。
