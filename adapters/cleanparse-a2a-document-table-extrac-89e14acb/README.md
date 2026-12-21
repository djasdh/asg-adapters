# CleanParse A2A 文档与表格提取适配器

## 身份与上游

- adapterId：`cleanparse-a2a-document-table-extrac-89e14acb`
- 上游：CleanParse A2A Document & Table Extractor（`io.github.ZhannaBee/cleanparse-a2a`）
- 仓库：<https://github.com/ZhannaBee/a2a-doc-extractor-api>
- MCP 地址：`https://cleanparse-a2a-api.onrender.com/mcp`（Streamable HTTP）
- 上游文档：<https://cleanparse-a2a-api.onrender.com/docs>
- 上游修订：`26c5dbe511780315dbaa716f8dc645b5e1f5f389`

适配器只读，仅调用 `extract_document` 与 `extract_tables`，不调用写操作，也不调用 `check_quota`。

## 对象与地址

所有引用都能冷启动解析，不依赖之前的搜索、工具列表或会话状态。提取是实时请求，不缓存页面；上游页面变化可能改变结果或表格位置。

### document

格式：

```text
cleanparse-a2a-document-table-extrac-89e14acb@document=url=<http(s) URL>
```

示例：

```text
cleanparse-a2a-document-table-extrac-89e14acb@document=url=https://example.com
```

解析时调用 `extract_document`，参数为 `{"url": <地址中的 URL>}`。`data` 是上游返回的 JSON 对象，字段保持原样。

### table

格式：

```text
cleanparse-a2a-document-table-extrac-89e14acb@table=url=<encodeURIComponent(http(s) URL)>&index=<零基序号>
```

示例：

```text
cleanparse-a2a-document-table-extrac-89e14acb@table=url=https%3A%2F%2Fwww.w3schools.com%2Fhtml%2Fhtml_tables.asp&index=0
```

解析时调用 `extract_tables`，参数为 `{"url": <解码后的 URL>}`，从响应的 `tables` 数组（或 `data.tables`）取出指定位置。`data` 归一化为 `{ "index": 序号, "table": 原始表格数据 }`，并通过 `links.document` 指向同一 URL 的文档对象。

`index` 是上游数组位置，不是上游签发的持久 ID；页面变化时同一序号可能对应不同表格。序号越界返回 `OBJECT_NOT_FOUND`。

### 未声明的对象

- `model`：材料中没有可独立寻址的模型记录，未声明。
- 配额查询 `check_quota` 只是计费辅助信息，不伪装成业务对象。
- 上游不支持按关键词搜索业务对象，因此 `provides` 为空，不提供 `search_engines`。

## 凭据要求

上游文档明确说明：

- `initialize`、`ping`、`tools/list` 可匿名访问；
- 所有 `tools/call` 都需要 `X-API-Key`、`Authorization: Bearer` 或经校验的 RapidAPI 代理头；
- 因此本适配器的两个对象都需要有效 API Key，没有可匿名读取的业务数据示例。

免费 Key（文档称每日 50 次）通过上游 REST 接口签发，例如：

```sh
curl -X POST "https://cleanparse-a2a-api.onrender.com/v1/keys/issue" \
  -H "Content-Type: application/json" \
  -d '{"label":"asg-adapter"}'
```

把返回的 Key 放入网关进程环境变量 `CLEANPARSE_API_KEY`。`gateway.yaml` 只使用 `env:CLEANPARSE_API_KEY` 占位，不包含实际凭据。密钥缺失或失效时，解析抛出 `OBJECT_AUTH_REQUIRED`；超出配额或上游限流等错误映射为 `OBJECT_UNAVAILABLE`，错误信息保留上游摘要。

## 部署

1. 在网关运行环境中设置 `CLEANPARSE_API_KEY`。
2. 部署本适配器的 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 片段。
3. 网关以远程 Streamable HTTP 连接上游；两个工具各绑定一个 `mcp_sources` 实例，并归入扩展键 `cleanparse_a2a_document_table_extrac_89e14acb`（网关键名不允许连字符，故与 adapterId 分开）。
4. 上游运行在 Render，冷启动可能较慢，工具超时设为 60 秒。

无需安装 npm 包或额外依赖，`index.mjs` 使用 Node.js 内置能力。

## 未实测情况与对接注意

- 编写时没有可用的 CleanParse API Key，未对 `tools/call` 做真实调用验证；上述凭据要求和接口路径来自上游仓库 README。
- 材料只给出工具名 `extract_document`、`extract_tables` 与 REST 路径，没有附工具的完整 JSON Schema。适配器按 URL 提取的常见入参形式传入 `{"url": ...}`；若线上工具使用其他参数名或响应包装，需要以实际 `tools/list` 结果校准。
- 表格选择假定响应在 `structuredContent` 或文本 JSON 的 `tables` / `data.tables` 中给出数组；若上游采用其他字段，需同步调整 `findTables`。
- 文档示例 `https://example.com` 可用于验证地址格式与鉴权链路，但该页面通常没有表格；表格示例选用了含 HTML 表格的公开静态页面，其 `index=0` 是否可解析仍取决于上游当时返回的表格顺序。
- 上游的 SSRF 防护会拒绝回环、内网和云元数据地址；此类 URL 不会被本适配器放行到上游，而是由上游调用失败并映射为对象错误。
