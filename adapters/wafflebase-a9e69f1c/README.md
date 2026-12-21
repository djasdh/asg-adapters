# Wafflebase 只读适配器

- 适配器 ID：`wafflebase-a9e69f1c`
- 上游平台：Wafflebase（协作办公套件）
- 上游仓库：https://github.com/wafflebase/wafflebase
- 上游 MCP 地址：https://api.wafflebase.io/mcp（streamable-http）
- 鉴权方式：OAuth 2.1；服务默认只读

适配器身份与平台身份分开：平台名为 Wafflebase，适配器实例标识为 `wafflebase-a9e69f1c`，对外地址形如 `wafflebase-a9e69f1c@<type>=<documentId>`。

## 对象

| type | 说明 | 地址格式 |
| --- | --- | --- |
| `document` | 文本文档 | `wafflebase-a9e69f1c@document=<documentId>` |
| `note` | Markdown 笔记 | `wafflebase-a9e69f1c@note=<documentId>` |
| `sheet` | 电子表格 | `wafflebase-a9e69f1c@sheet=<documentId>` |
| `slide` | 演示文稿 | `wafflebase-a9e69f1c@slide=<documentId>` |

对象 ID 使用 Wafflebase 文档 ID（UUID 或等价的不透明标识）。示例中的 UUID 仅表示地址格式，其中 `document` 示例取自仓库 README 的公开演示链接；示例不保证当前仍然存在或属于对应类型。

## 部署与凭据

1. 将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 放入 ASG 网关对应目录。
2. 在网关环境中设置 `WAFFLEBASE_AUTHORIZATION`，值为完整的 HTTP Authorization 头内容，例如 `Bearer <OAuth access token>`。不要把真实令牌写入配置文件。
3. 上游要求 OAuth 2.1 授权，当前材料未提供无需凭据即可读取的公开动态接口；因此未提供匿名示例。访问令牌需由 Wafflebase 的 OAuth 流程或受支持的令牌签发方式获取。
4. 网关仅绑定只读工具 `get_document`，适配器只通过 `ctx.mcp.call` 访问上游，不调用任何写操作。

## 能力范围与未实测说明

- 每个对象地址可冷启动直接解析：调用上游 `get_document` 读取文档元数据，并校验文档类型与地址类型一致。
- 给定材料未包含可核实的搜索或列表工具 Schema，因此未提供全文搜索能力，也未声明搜索源。
- 未进行线上实测：编写时没有可用的 Wafflebase OAuth 凭据，也未拿到上游 MCP 的完整工具清单和响应字段定义。实现按 `get_document` 这一只读文档读取接口及其可能返回的 `document`/`data`/`result` 包装进行解析，并兼容 `structuredContent` 或文本 JSON 响应。部署前应以实际服务返回核对工具名、参数名（当前使用 `documentId`）、文档类型字段 `kind`/`type` 的取值以及字段映射。
