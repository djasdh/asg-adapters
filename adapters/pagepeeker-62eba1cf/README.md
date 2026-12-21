# PagePeeker 网站截图适配器（pagepeeker-62eba1cf）

## 上游

- 服务：PagePeeker 托管 MCP，注册名 `com.pagepeeker/screenshots`。
- 地址：`https://api.pagepeeker.com/mcp`（Streamable HTTP）。
- 仓库：`https://github.com/PagePeeker/mcp`，证据版本 `1.0.2`，提交 `a8c7826d27947b3217731cfb91c61a7004f970d4`。
- 本适配器只通过 `ctx.mcp.call` 访问上游，只调用只读/渲染类工具 `take_screenshot` 与 `get_usage`，不调用写操作。

## 对象与地址

- `pagepeeker-62eba1cf@screenshot=<网页 URL 编码>`：解析时调用 `take_screenshot`，请求指定网页的截图。示例：`pagepeeker-62eba1cf@screenshot=https%3A%2F%2Fexample.com%2F`。返回数据保留上游的标题、描述、最终地址、HTTP/任务状态、排队 ID 等元数据，并保留图片内容块（图片 URL 或 base64 `dataUri`）。若上游在 45 秒内未完成，按文档会返回带排队 ID 的结果；本适配器不自动轮询 `get_screenshot`，排队信息会原样出现在对象数据中。
- `pagepeeker-62eba1cf@usage=current`：解析时调用 `get_usage`，返回当前账户的账单周期、已用渲染次数和限额等用量信息。

`take_screenshot` 每次新渲染会计入套餐额度，命中缓存不计数；`get_usage` 用于查看额度。当前没有可用的搜索工具，因此未声明搜索能力。

## 部署

`gateway.yaml` 直接以 HTTP 方式连接托管 MCP，不需要安装 npm 包。部署前设置环境变量：

```bash
export PAGEPEEKER_AUTHORIZATION='Bearer <你的 PagePeeker API Key>'
```

网关会把 `PAGEPEEKER_AUTHORIZATION` 作为完整的 `Authorization` 请求头发送。不要把真实密钥写入本文件或 `gateway.yaml`。

## 凭据要求

- 上游需要 PagePeeker API 密钥；在 `https://my.pagepeeker.com/api-keys/` 创建。免费套餐每月有 500 次渲染额度。
- 上游也支持在支持 OAuth 的 MCP 客户端中登录授权，但本网关配置使用环境变量中的 API 密钥，不实现交互式 OAuth 流程。
- 无有效密钥时，截图和用量对象都会失败，并优先返回 `OBJECT_AUTH_REQUIRED`。

## 未实测情况

本次交付没有使用真实 API 密钥连接上游，因此未验证实际响应字段、排队结果的具体字段名、错误文本和图片内容块形态。实现基于节选文档中列出的工具名称与职责；`take_screenshot` 的 `url` 参数名按工具说明使用，`get_usage` 以无参数方式调用，均需在具备凭据后联调确认。截图对象对未知字段保持透传，以减少上游响应细节差异带来的影响。
