# dearkarl 适配器

`dearkarl-2a5ca4ad` 是 dearkarl 的只读 ASG 适配器。dearkarl 给用户一个秘密邮箱地址，用户把邮件转发过去后，邮件会作为 Markdown 文件供 AI 读取；它不读取用户的原邮箱。

## 上游与地址

- 上游：`com.dearkarl/dearkarl`，dearkarl hosted MCP
- 地址：`https://dearkarl.com/mcp`，streamable HTTP
- 源码仓库：`https://github.com/jaal/dearkarl-app`（托管版并非开源；`self-hosted/` 为 MIT）
- 官网：`https://dearkarl.com/forward-to-claude`

如果使用自建版本，请把 `gateway.yaml` 中三个实例的 `url` 换成自建部署的 MCP 地址。

## 对象

- `dearkarl-2a5ca4ad@address=me`：当前账号的秘密转发邮箱地址。
- `dearkarl-2a5ca4ad@collection=inbox`：已转发邮件集合，返回 `items`，每项通过 `ref` 指向一封邮件的 Markdown 文件对象；上游给出游标时，`links.next` / `links.prev` 提供翻页引用。
- `dearkarl-2a5ca4ad@file=<标识>`：一封邮件的只读 Markdown 文件，标识来自邮件集合条目，使用时做 URL 编码。清单中的 `welcome.md` 仅示意地址格式，实际值以集合返回的 `ref` 为准。

该适配器没有声明搜索能力：现有材料未给出可搜索接口或可检索字段，只提供已验证能力范围内的地址、列表和文件读取。

## 部署

把 `gateway.yaml` 中的 `search.sources` 和 `extensions` 片段合并到网关配置，确保三个原生工具各自绑定一个实例：

- `dearkarl_2a5ca4ad_address` → `get_address`
- `dearkarl_2a5ca4ad_email` → `list_emails`
- `dearkarl_2a5ca4ad_file` → `read_email`

`index.mjs` 中已经封装了对象地址解析、集合分页、文件标识解码、响应解析和错误映射。`ctx.mcp.call` 是访问上游的唯一通道，不执行任何写操作。

## 凭据要求

托管服务需要先在 dearkarl 使用 Google 登录并完成授权；MCP 端点为需要授权的远端服务。`gateway.yaml` 使用：

```yaml
Authorization: "env:DEARKARL_AUTHORIZATION"
```

部署时在网关环境中设置 `DEARKARL_AUTHORIZATION`，其值应为完整的授权头内容，例如 `Bearer <有效的 dearkarl 访问令牌>`。不要把实际令牌写入配置文件或仓库。若目标部署不使用静态授权头，而只支持 MCP OAuth 交互授权，则需要由网关或外部代理先完成 OAuth 并注入 Authorization 头；本适配器不实现登录流程。

## 未实测情况

本次没有联网访问 `https://dearkarl.com/mcp`，也没有执行真实的 OAuth 或令牌授权，因此以下事项需要在部署前核对：

- 实际授权方式、令牌受众以及令牌过期后的刷新方式。
- 上游工具的精确名称、入参 Schema 和返回字段。材料只说明了“读取转发邮件”的能力和对象范围，没有附 `tools/list` 或工具级 Schema；当前绑定按 `get_address`、`list_emails`、`read_email` 以及读取时的 `{ id }` 参数实现，响应解析兼容常见的结构化字段、文本 JSON 和 MCP text content。
- `list_emails` 是否实际返回 `nextCursor`、`previousCursor` 等游标字段；没有游标时集合只返回当前页，不伪造翻页链接。
- 上游实际返回的邮件文件标识字段；适配器会从 `id`、`filename`、`fileName`、`name`、`path`、`key`、`slug` 中取第一个可用值。
- 秘密地址接口是否返回可直接识别的邮箱字符串；解析失败时会抛出 `OBJECT_UPSTREAM_ERROR`，不会返回占位地址。
- 邮件正文是否始终以 Markdown 文本返回；没有正文时抛出 `OBJECT_UPSTREAM_ERROR`。

## 错误与安全

- 无效地址抛出 `OBJECT_INVALID_REF`。
- 上游报告未授权、令牌失效、401 或 403 时抛出 `OBJECT_AUTH_REQUIRED`。
- 上游报告对象不存在或 404 时抛出 `OBJECT_NOT_FOUND`。
- 工具错误、空响应和无法解析的响应都会抛错，不会被当成业务对象返回。
- 适配器只读，不调用发送、删除、配置或账号类工具，也不保存或输出凭据。
