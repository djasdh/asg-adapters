# Soluble(s) 播客适配器

适配器 ID：`soluble-s-podcast-de-journalisme-de-4cc5189a`

## 上游与地址

- 上游项目：`petitsolu/soluble-mcp`，文档标注版本 `1.2.0`，仓库 `https://github.com/petitsolu/soluble-mcp`。
- 上游 MCP 远端：`https://mcp.csoluble.media/api/mcp`，Streamable HTTP。
- 节目官网：`https://csoluble.media`。
- 上游定位：法语解决方案新闻播客，内容涉及气候、生态、社会与具体行动；文档声明工具均为只读。
- 部署方式：直接连接上游托管的远端 MCP，不需要本地安装或启动子进程。网关配置见 `gateway.yaml`，仅绑定本适配器实际使用的原生工具 `search_solutions_concretes`。

## 凭据要求

上游文档标注 `No Auth Required`，远端地址未要求认证头。本适配器不需要任何凭据或环境变量，不包含实际凭据。若未来上游改为需要认证，应在网关传输配置中用 `env:NAME` 占位注入，而不是写入仓库。

## 暴露能力

### 搜索

提供 `gateway.search:soluble-s-podcast-de-journalisme-de-4cc5189a` 搜索入口，调用上游 `search_solutions_concretes`，参数为 `query`。返回单行文本结果，每条结果包含可再次解析的 `podcast` 引用。`options.recallLimit` 只在上游返回结果数量内截取，不会请求上游未文档化的分页参数。

### 对象 `podcast`

上游文档没有提供按稳定节目 ID 查询的单条读取工具，因此本适配器不伪造节目 ID。`podcast` 地址由“搜索关键词 + 该次搜索结果中的 1 起始序号”组成，例如：

- `soluble-s-podcast-de-journalisme-de-4cc5189a@podcast=climat/1`
- `soluble-s-podcast-de-journalisme-de-4cc5189a@podcast=biodiversit%C3%A9/1`

解析时重新执行同关键词搜索并取对应序号的卡片，不依赖之前的搜索会话。它表示的是可冷启动重取的结果卡片位置，并非上游的永久节目标识；上游排序变化后，同一地址可能对应不同卡片或返回 `OBJECT_NOT_FOUND`。

## 响应处理与边界

- 优先读取 MCP 的 `structuredContent`，否则读取文本内容；文本若为 JSON 则解析，否则按 Markdown 标题、分隔线和链接粗略拆分为卡片。
- 保留上游卡片对象的原始字段，不猜测或补造节目标题、日期、链接等业务字段。
- 上游工具错误会转换为明确错误，不会当成播客对象返回。
- 本适配器只读，不调用任何写操作，也不直接访问 MCP 之外的 HTTP 接口。
- 未提供 `transcript` 或 `climate` 独立对象：现有文档没有按 ID 获取单集文字稿或气候主题实体的工具或 Schema，不能把搜索结果强行当作独立实体。文档提到的 Junior 版本等能力也未绑定，因为本适配器当前只实现通用播客搜索。

## 未实测情况

本适配器未在真实网关中对线上 MCP 做端到端实测。已知信息来自上游 README 的摘要和工具表，缺少每个工具完整的输出 Schema，因此：

- 搜索依赖 `search_solutions_concretes` 的 `query` 参数；
- JSON 字段识别和 Markdown 卡片拆分属于兼容性处理，实际返回结构可能不同；
- 示例中的 `climat`、`biodiversité` 来自上游文档中出现的真实查询词，但不保证对应序号当前一定存在；
- 上游响应排序、结果数量和是否提供结构化输出均未验证。部署后应先执行示例查询确认实际返回格式，再决定是否需要收紧解析逻辑。
