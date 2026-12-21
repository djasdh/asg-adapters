# TeleTraff 文档适配器

适配器 ID：`teletraff-docs-aeeec165`。上游是 TeleTraff 公开文档 MCP 服务，远端地址为 `https://teletraff.com/api/public/v1/docs-mcp`。根据上游说明，该服务用于搜索和阅读 TeleTraff 的公开文档，包括模块指南、教程和 API 参考，不需要登录。

## 业务对象

### document

表示 TeleTraff 公开帮助文档或指南中的一篇文档。

- 引用格式：`teletraff-docs-aeeec165@document=<文档标识>`
- 示例：`teletraff-docs-aeeec165@document=api`
- 读取输入：地址中的文档标识会进行 URL 解码，然后作为 `get_guide` 的 `id` 参数传入。
- 读取输出：返回 `{ type: "document", data }`。`data` 是上游 `get_guide` 返回的文档对象；适配器只剥掉可能存在的 `guide`、`document` 或 `data` 包装层，不重写正文和字段。
- 失败行为：地址格式错误抛出 `OBJECT_INVALID_REF`；上游明确表示未找到时抛出 `OBJECT_NOT_FOUND`；明确表示认证或权限错误时抛出 `OBJECT_AUTH_REQUIRED`；其他上游错误原样转为异常。

## 搜索能力

声明的搜索引擎为 `gateway.search:teletraff-docs-aeeec165`，名称与 ID 一致。

- 业务输入：`query` 查询字符串，以及可选的 `recallLimit` 召回数量上限。
- 上游处理：调用绑定的 `teletraff_docs_list_guides`，它对应上游工具 `list_guides`。适配器从响应中的 `guides`、`items`、`data`、`results` 等列表字段提取文档条目。
- 中间转换：把查询按空白拆成词项，在文档标题、描述、标签、分类和标识中做不区分大小写的全部词项包含匹配。返回数量默认 10，最多 50。每条结果被压成单行文本，避免网关把一条结果拆成多个候选。
- 业务输出：成功时为 `{ ok: true, latencyMs, results: [{ ref, text }] }`，其中 `ref` 是可直接传给 `resolve` 的文档引用；失败时为 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 搜索不预取文档正文；正文只能通过结果中的 `ref` 另外读取。

## 使用的上游工具与必要转换

| 绑定名 | 上游工具 | 用途 | 必要转换 |
| --- | --- | --- | --- |
| `teletraff_docs_list_guides` | `list_guides` | 搜索候选文档 | 解析列表响应，提取稳定标识与标题、摘要；本地按词项匹配并限制条数 |
| `teletraff_docs_get_guide` | `get_guide` | 按标识读取单篇文档 | 从对象地址解析并解码文档标识，以 `{ id }` 调用，剥掉常见包装层 |

将列表结果中的标识 URL 编码后写入 `document` 地址；读取时解码，再交给 `get_guide`。因此调用者不需要预先取得内部 ID，可以凭搜索结果或已知文档标识直接冷启动读取。

## 部署方式

1. 将本目录作为扩展包部署，入口为 `index.mjs`，清单为 `asg-extension.json`。
2. 将 `gateway.yaml` 片段合并进网关配置。两个上游工具各自使用独立绑定，均为仅适配器可用的 `mcp` 源。
3. 上游为远端 Streamable HTTP 服务，使用 `type: http` 和上述文档 MCP URL，不需要本地 `npx` 启动，也不需要安装 npm 包。
4. 修改上游地址或超时时，同时更新两个绑定；`mcp_sources` 必须覆盖这两个绑定。

## 凭据要求

公开文档 MCP 被描述为无需登录。因此本适配器没有配置 `Authorization` 头，也没有声明任何凭据环境变量。如果实际部署时该端点改为要求令牌，需要由部署者在网关层为该源添加 `headers`，并用 `env:变量名` 提供令牌，不要把真实令牌写入 YAML 或本文件。

## 未实测情况与限制

- 以上实现依据的是上游注册信息和仓库说明；没有在本次生成环境中实际连接远端 MCP 服务，也没有执行真实搜索或读取。
- 材料只明确列出了 TeleTraff MCP 的工具名和职责，没有给出公开文档 MCP 的工具参数 Schema 和响应 Schema。因此 `list_guides` 的无参数调用形式、列表响应字段名，以及 `get_guide` 的 `id` 参数名是适配器采用的最保守约定，需要在真实端点核对。
- 示例 `api` 对应 TeleTraff 公开文档中的 API 参考入口，但该值是否能被 `get_guide` 当作文档标识接受尚未实测。若读取返回未找到，该示例应替换为真实搜索返回的文档标识；替换时不要伪造标识。
- 如果 `list_guides` 实际需要分页参数、语言参数或只返回部分文档，当前适配器只读取一次列表；未提供的分页、语言选择等应作为后续明确业务参数补充，不能靠猜测首项代替。
- 没有实现文档的写入、评论、用户或邮件相关能力；这些只在注册表对象标签中出现，没有对应的上游工具和 Schema 证据。
