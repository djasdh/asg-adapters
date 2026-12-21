# shooster-holdings-9ee380f3

Shooster Holdings 公开研究适配器，仅暴露上游文档明确支持的 `portfolio` 业务对象。

## 业务输入

唯一输入是对象地址：

- `shooster-holdings-9ee380f3@portfolio=current`
- `shooster-holdings-9ee380f3@portfolio=previous`

网关将 `@` 后的 `portfolio=current` 或 `portfolio=previous` 交给 `resolve`。其他地址一律抛出 `OBJECT_INVALID_REF`。适配器不要求调用者先搜索、先读取工具列表或提供上游内部 ID。

## 业务输出

成功时返回：

```json
{
  "type": "portfolio",
  "data": {
    "status": "current",
    "content": "list_portfolio 的原始返回内容"
  }
}
```

- `data.status` 是请求的公开状态。
- `data.content` 优先保留 MCP 的 `structuredContent`；如果上游只返回文本，则尝试按 JSON 解析，解析失败时保留原始文本。适配器不猜测字段结构，也不筛掉记录。
- 公司记录、状态字段等均保持在 `content` 中内嵌，不创建公司引用，也不预取其他对象。

## 上游工具与转换

- 上游端点：`https://shoosterholdings.com/mcp`，Streamable HTTP，公开匿名读取。
- 使用工具：`list_portfolio`。
- 调用参数：`{"status":"current"}` 或 `{"status":"previous"}`。依据上游文档，状态取值为 `current` 或 `previous`。
- 参数转换：只把适配器地址中的状态解析出来，然后原样传给上游。
- 响应处理：
  - 上游标记 `isError` 时抛错，并按错误文本映射为 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `UPSTREAM_ERROR`。
  - 优先读取 `structuredContent`。
  - 没有结构化内容时，读取文本内容；能解析为 JSON 就返回解析结果，否则保留原始文本。
  - 没有任何可用内容时抛出 `UPSTREAM_ERROR`。
- 适配器不绑定或调用 `list_team`、`list_history`。

## 未提供的对象与能力

- 不提供独立 `company` 对象：文档只说明组合记录带有 `status` 字段，没有给出可用于冷启动定位的稳定公司标识或完整记录 Schema。把数组下标、公司名或猜测的字段当成 ID 会产生不可靠引用，因此公司记录只内嵌在投资组合对象中。
- 不提供 `article` 对象：材料只说明站点发布文章，没有给出可调用的文章读取工具或响应 Schema。
- 不提供搜索：文档中的 `list_portfolio` 只接受状态参数，没有查询词或搜索接口。按关键字筛选应由 Agent 在取得 `content` 后完成。
- 存在 `portfolio` 与 `company` 两个概念，但只有 `portfolio` 有足够的接口证据，因此 `manifest.objects` 只声明这一种业务类型。

## 部署

将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并到网关配置。该适配器只有一个私有上游绑定 `shooster_holdings_9ee380f3_list_portfolio`，`extensions` 键与 manifest 的 `adapterId` 完全一致。

运行时不执行 `tools/list` 探测，也不使用会话缓存；每次读取都直接调用 `list_portfolio`，因此已知地址可以冷启动读取。

## 凭据要求

无需凭据或请求头。上游公开说明匿名读取即可；材料中另行提到的员工登录网关 `https://mcp.shoosterholdings.com` 不属于本适配器的上游，未接入。

## 未实测情况

编写本包时没有实际请求线上 MCP 端点，因此以下事项需部署后做一次真实冒烟测试确认：

1. `list_portfolio` 工具名、`status` 参数名及 `current` / `previous` 取值与线上一致。
2. 线上响应是 MCP `structuredContent` 还是文本内容。代码对两者都做了处理，但未验证实际字段布局。
3. `portfolio=current` 与 `portfolio=previous` 是否能成功返回。即使某个状态没有记录，只要上游正常返回空结果，仍应视为成功读取该状态对象。
4. 若上游要求额外请求头、返回非文本/非结构化内容，或端点行为与公开文档不同，需要根据实测响应调整适配器。
5. `list_portfolio` 返回的公司记录是否具备稳定标识尚未核实，因此当前不生成公司对象链接。
