# papergarden 绘本适配器

适配器标识：`papergarden-99ae4d8f`（平台 `papergarden` 与适配器身份分开）。只读，仅通过 `ctx.mcp.call` 调用上游。

## 上游与地址

- 上游 MCP：`https://papergarden.ai/mcp`（Streamable HTTP，托管服务，无需本地安装）
- 上游项目：`https://github.com/ocluf/papergarden-mcp`（revision `ecdbe0a4853a3e91719b018d58a5d6edab5a87e1`）
- 官网：`https://papergarden.ai`
- 上游为函数式托管服务，没有 npm 包可经 `npx` 启动，网关以远端 HTTP 接入。

## 接入对象

仅实现有文档可查证的 `book` 对象，且只使用只读工具：

| 地址 | 上游工具 | 说明 |
| --- | --- | --- |
| `papergarden-99ae4d8f@book=<bookId>` | `get_book` | 读取自己可编辑的绘本；`bookId` 同时是编辑密钥，不要放进公开链接 |
| `papergarden-99ae4d8f@book=view:<shareToken>` | `view_book` | 通过分享链接 `/b/<shareToken>` 中的令牌只读读取绘本，不需要 `bookId` |

- `get_book` 返回的 `viewUrl` 若包含 `/b/<shareToken>`，会在对象的 `links.view` 中给出可解析的只读引用。
- 示例中的 `abc123`、`AbCdEf123456` 只是格式示例，不是实测可用的真实 ID 或令牌；实际地址必须来自真实的 `bookId` 或分享链接。
- 未实现 `chat`、`image`、`order`：节选文档没有给出能独立寻址读取这些业务对象的只读工具；`order` 仅表现为交互控件里的下单入口，`image` 表现为绘本内部素材。
- 未实现的工具：`get_guide`、`show_book` 不属于独立业务对象；`create_book`、`set_book`、`add_pages`、`delete_pages`、`move_page`、`duplicate_page` 等均为写操作，按只读要求排除。
- 没有可查证的搜索工具，因此不声明 `provides: ["search"]` 与搜索入口。

## 凭据要求

- 上游要求 OAuth 2.1 登录（免费账号），客户端首次访问时打开登录页。未假设任何可用凭据。
- `gateway.yaml` 通过 `Authorization: "env:PAPERGARDEN_AUTHORIZATION"` 传入访问令牌，环境变量的值是完整请求头，例如 `Bearer <OAuth 访问令牌>`。请自行通过正规 OAuth 流程取得令牌后注入环境变量，本文件不包含任何实际凭据。
- 若网关自身支持对上游客端做 OAuth 发现与刷新，可去掉该请求头，由网关管理登录。令牌缺失或过期时，实现返回 `OBJECT_AUTH_REQUIRED`。
- `book=<bookId>` 虽然是匿名绘本的编辑密钥，但仍经同一需要登录的 MCP 端点访问。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入适配器目录，由 ASG 加载入口。
2. 将 `gateway.yaml` 片段合并进网关配置，并把 `PAPERGARDEN_AUTHORIZATION` 注入网关进程环境。
3. 按 `papergarden-99ae4d8f@book=...` 形式解析地址，冷启动即可直接 `fetch`，不依赖之前的搜索或会话状态。

## 未实测与假设

- 未连接真实上游实测：本文档基于仓库 README 与服务器清单节选编写，未在有效 OAuth 令牌下调用过 `get_book` 或 `view_book`。
- 工具入参按文档中出现的标识符采用 `{ bookId }` 与 `{ shareToken }`，上游若使用别的参数名或额外必填参数，需要按实际 Schema 调整。
- 响应按文档描述视为顶层绘本对象（含 `version`、`surfaces`、`printReady`、`viewUrl` 等字段之一）；若上游实际包装为其他结构，需要调整解析与校验逻辑。
- 错误分类依据错误文本中的认证/未找到关键字推断；上游若使用结构化错误码，应改为按错误码判断。
- `ctx.mcp.call` 的第三个参数假定支持 `{ signal }` 用于取消；若运行时签名不同，可去掉该参数而不影响读取逻辑。
