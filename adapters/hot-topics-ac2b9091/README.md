# hot-topics-ac2b9091

ASG 单源适配器，对应上游 **Hot Topics MCP**（`com.goaimoat/hot-topics`）。

## 上游与地址

- 上游仓库：`https://github.com/jayniebingyu-cyber/hot-topics-mcp`
- 固定版本：`c6be92a0c20ae0a0991a44c119ff4623cca88394`
- 托管 MCP 地址：`https://hot.mcp.goaimoat.com/mcp`（Streamable HTTP）
- 使用工具：仅调用只读工具 `get_trending`

适配器对象地址：

- `hot-topics-ac2b9091@trend=<source>:<position>`
- `source` 可为 `weibo`、`baidu`、`zhihu`、`google_trends`
- `position` 为上游 `get_trending({track:"raw", sources:[source]})` 返回列表中的顺序位次，从 1 开始，最大 50
- 示例：`hot-topics-ac2b9091@trend=weibo:1`

`trend` 返回 `{ source, position, title }`。热点为实时数据，同一地址在不同时间可能对应不同标题；位次是上游返回列表中的顺序，不等同于平台官方排名。

## 部署

将 `gateway.yaml` 合并到网关配置即可，无需安装上游包。网关通过远端 Streamable HTTP 调用托管 MCP，只绑定 `get_trending`，超时为 30 秒。`index.mjs` 只通过 `ctx.mcp.call` 访问该工具，不执行写操作。

未声明 `provides:["search"]`：上游 `get_trending` 只支持赛道和来源过滤，未提供任意关键词检索。

## 凭据与配额

正常情况下无需配置凭据，托管端点按来源 IP 提供每日 10 次免费 `tools/call`；超过免费额度后需要上游付费额度或 API Key。当前配置未注入任何凭据，因为材料未说明 MCP 端点接收密钥的请求头名称或参数。额度耗尽、密钥无效或余额不足时，上游错误会被映射为 `OBJECT_AUTH_REQUIRED`。

## 实现说明

- 冷启动解析：根据地址中的来源和位次直接调用 `get_trending`，不依赖 search、工具列表或历史会话。
- 响应解析：兼容 MCP `structuredContent`、文本中的 JSON，以及常见的 Markdown 有序/无序列表。
- 错误：地址格式错误抛 `OBJECT_INVALID_REF`；位次超出当前列表抛 `OBJECT_NOT_FOUND`；上游错误或空列表抛相应错误，不返回臆造的热点。
- 仅暴露热点对象，未适配 `get_reddit_intel`。

## 未实测情况

编写时未向托管端点发起真实请求，材料只包含 `server.py` 节选，未提供 `get_trending` 的完整响应示例或输出 Schema。解析器按已知工具名、参数和常见返回形式做了兼容，但托管端点的实际响应结构、免费额度在 MCP 调用上的具体计费表现及付费密钥传递方式均未实测；如果线上返回格式与兼容范围不符，会报错而不会伪造数据。
