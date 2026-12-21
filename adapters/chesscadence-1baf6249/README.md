# ChessCadence 单源适配器

- 适配器 ID：`chesscadence-1baf6249`
- 上游：ChessCadence MCP，`com.chesscadence/chesscadence`
- 地址：`https://chesscadence.com/mcp`，Streamable HTTP 远端服务
- 平台与适配器身份：平台为 ChessCadence；本仓库身份为 ASG 单源适配器 `chesscadence-1baf6249`

## 对象与定位方式

仅暴露可独立寻址的 `game` 与 `review`，两者均通过 ChessCadence 的只读工具生成评析结果：

- `game=url:<编码后的对局链接>` / `review=url:<编码后的对局链接>`：调用 `review_game`，链接必须属于 Chess.com 或 Lichess 的对局页面。
- `game=pgn:<编码后的 PGN>` / `review=pgn:<编码后的 PGN>`：调用 `review_pgn`。

URL 与 PGN 必须做 URL 编码。例如：

```text
chesscadence-1baf6249@game=pgn%3A1.%20f3%20e5%202.%20g4%20Qh4%23%200-1
chesscadence-1baf6249@review=pgn%3A1.%20f3%20e5%202.%20g4%20Qh4%23%200-1
```

该示例 PGN 是完整合法对局（黑方将杀）。`game` 对象返回顶层 `links.review` 指向同一输入对应的评析对象。

上游没有文档化“按 ChessCadence 评析链接反查棋局”的工具，因此没有把评析链接本身做成可解析引用；`data` 中的评析链接是上游返回内容。适配器不提供搜索能力，也不调用任何写操作。

## 部署

使用随附的 `gateway.yaml`：`review_game` 与 `review_pgn` 分别绑定同名的独立 MCP 源实例，并挂载到扩展 `chesscadence-1baf6249`。启动方式为直接连接远端 `https://chesscadence.com/mcp`，无需本地 npm 包。

## 凭据要求

上游文档明确说明该 MCP 服务无需登录、只读，因此当前配置不含认证头或密钥。如果上游未来启用认证，需要在网关源码的 headers 中使用 `Authorization: "env:变量名"`，凭据只通过部署环境提供，不写入本仓库。

## 未实测情况

- 节选未提供 `review_game`、`review_pgn` 的输入与输出 JSON Schema。实现按工具名称和文档语义使用参数 `url` 与 `pgn`，这是当前最可能的上游入参命名，但尚未对真实服务实测确认。
- 未实际验证远端服务连通性、返回字段结构、错误文本或 Chess.com/Lichess 链接路径覆盖范围；响应解析优先取 `structuredContent`，其次解析文本内容中的 JSON，纯文本则原样放入 `data.text`。
- 未确认 PGN 是否需要完整七标签头或仅需合法走子文本；示例采用无标签的合法 PGN 走子文本，建议部署后先用该示例验证。
- 未把 `opening_stats`、`player_snapshot`、`rating_benchmarks` 等其他上游工具纳入本适配器，因为本任务仅声明 `game` 与 `review` 对象。
