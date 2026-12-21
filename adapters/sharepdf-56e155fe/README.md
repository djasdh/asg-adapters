# SharePDF 适配器（sharepdf-56e155fe）

## 上游与地址

- 上游：SharePDF MCP，Registry 名称 `app.sharepdf/sharepdf`，版本 `1.2.1`
- 远端地址：`https://sharepdf.app/mcp`（Streamable HTTP）
- 上游仓库：`https://github.com/vempushq/sharepdf-mcp`
- 适配器地址前缀：`sharepdf-56e155fe@`

## 已提供的只读对象

| 对象类型 | 示例 ref | 调用的上游工具 | 说明 |
| --- | --- | --- | --- |
| `account` | `sharepdf-56e155fe@account` | `get_account` | 当前账户与套餐限额信息 |
| `documents` | `sharepdf-56e155fe@documents` | `list_documents` | 当前账户的文档列表，上游文档记录内嵌在 `data` 中 |

`documents` 与 `account` 之间通过业务关联 `links` 互相引用。未提供按单篇文档寻址的 ref，因为现有材料没有给出 `get_document` 的稳定入参和文档 ID 格式，不能安全地构造独立地址。

## 部署

1. 将 `gateway.yaml` 中的两个上游工具实例加入网关配置。
2. 在运行网关的环境中设置鉴权变量：
   ```sh
   export SHAREPDF_AUTHORIZATION="Bearer <你的 SharePDF API Key>"
   ```
   `gateway.yaml` 只使用 `env:SHAREPDF_AUTHORIZATION` 占位，不包含实际凭据。
3. API Key 在 SharePDF 的 **Settings → API & connections** 中创建。支持 OAuth 的客户端也可以直接在 SharePDF 完成登录授权，但本网关片段使用请求头中的 Bearer API Key。

## 凭据要求与公开数据

- 所有已实现的对象都依赖登录后的 SharePDF 账户，上游没有提供无需凭据即可读取的公开文档或 PDF 示例。
- 在请求头中提供 API Key，或由支持 OAuth 的客户端完成授权后，`get_account` 与 `list_documents` 才可读取真实数据。
- SharePDF 免费套餐可用基础功能；分析、线索类工具在免费套餐下可能需要升级。本适配器没有使用这些工具。

## 未实测与范围说明

- 未连接真实 SharePDF 服务做端到端实测；代码按上游文档列出的工具名称和“只读、通过 `ctx.mcp.call` 调用”的约束实现。
- `get_account` 与 `list_documents` 的详细响应字段在现有材料中没有完整 Schema，因此适配器校验响应必须是非空对象或数组后原样返回，不伪造字段或 ID。若上游返回结构变化，会抛出 `UPSTREAM_ERROR` 或 `OBJECT_AUTH_REQUIRED`，不会把错误包装成业务对象。
- `get_document` 的单文档 ID 入参未知，`get_analytics`、`list_leads` 的上下文入参和文档关联方式未在材料中给出，因此未实现，避免猜测接口或伪造文档引用。
- `share_document`、`create_document`、`start_upload`、`update_document` 属于写操作，按只读要求未接入。
- 上游未提供可查证的搜索查询参数，因此未声明搜索能力或搜索入口。
