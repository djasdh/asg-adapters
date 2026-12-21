# Pasal.id 印尼法规适配器（pasal-id-indonesian-law-a81d94a5）

## 上游与地址

- 上游项目：`Aturio/pasal-id-mcp`，修订 `7b3f9d2af333a234a04c8af904996b7834974544`，版本 `2.1.0`。
- 服务名称：Pasal.id — Indonesian Law。
- MCP 地址：`https://mcp.pasal.id/mcp`，传输方式为 Streamable HTTP（带状态与无状态两种协议版本）。
- 上游定位：检索印度尼西亚法律法规、解析法律引证、读取条文，并支持宪法法院（Mahkamah Konstitusi）判决检索。
- 适配器只读，不绑定反馈提交等写操作工具。

## 对象与能力

| 对象 | 引用格式 | 说明 |
| --- | --- | --- |
| `law` | `pasal-id-indonesian-law-a81d94a5@law=uu-13-2003` | 法规记录；按法规 ID 冷启动读取。 |
| `article` | `pasal-id-indonesian-law-a81d94a5@article=uu-13-2003/1` | 指定法规中的条文；返回 `links.law` 指向所属法规。 |
| `citation` | `pasal-id-indonesian-law-a81d94a5@citation=UU%2013%2F2003%20Pasal%201` | 解析引证文本；若上游返回 `law_id`，会附带 `links.law`。 |

同时提供搜索入口 `gateway.search:pasal-id-indonesian-law-a81d94a5`，调用上游法规搜索并把结果转换为 `law` 引用。搜索只返回单行文本，避免一个结果被拆成多个候选。

## 部署

1. 将 `index.mjs`、`asg-extension.json` 交给 ASG 网关加载。
2. 把 `gateway.yaml` 片段合并进网关配置。`gateway.yaml` 使用四个独立实例分别绑定 `search_laws`、`get_law`、`get_article`、`resolve_citation`，全部放入 `mcp_sources`。
3. 全部工具通过远端 Streamable HTTP 访问，不需要安装 npm 包或本地启动进程。
4. 设置环境变量 `PASAL_ID_TOKEN`。其值应为完整的 HTTP `Authorization` 头内容，例如 `Bearer <个人访问令牌>`；不要把令牌写入仓库或配置文件。

## 凭据要求

- 上游要求使用免费的 Pasal.id 账户登录。浏览器交互方式为 OAuth 2.1（动态客户端注册 + PKCE S256），自动化方式为个人访问令牌（PAT）。
- 本适配器通过静态请求头传递凭据，因此实际需要配置 PAT。适配器内部不实现浏览器 OAuth 流程；若网关支持对远端 MCP 的 OAuth，可改由网关完成授权并移除 `headers`。
- 未提供有效凭据时，上游调用失败会被归类为 `OBJECT_AUTH_REQUIRED`；对象不存在为 `OBJECT_NOT_FOUND`。

## 未实测与限制

- 当前环境没有 Pasal.id 凭据，所有远端调用均未实测；上述地址、传输和鉴权要求来自上游仓库 README。
- 任务所附 README 节选没有列出各工具的实际输入/输出 Schema。`gateway.yaml` 中的工具名以及实现中的参数候选，是依据服务公开描述中的“搜索法规、解析引证、读取条文、查看法规状态”能力确定的；代码对常见参数名做了有限兼容，并在遇到参数校验错误时尝试备选参数。如实际工具清单或参数不同，应相应调整绑定与调用参数。
- 引证对象与搜索结果的字段映射同样按常见上游响应形状处理（例如 `structuredContent`、`result`/`laws`/`items` 数组）。实际响应字段以上游为准。
- 宪法法院判决检索虽然在上游说明中出现，但本次对象清单只包含 `law`、`article`、`citation`，且没有其独立 Schema 证据，因此未单独建模。
- 未包含任何实际凭据、令牌或账户信息。
