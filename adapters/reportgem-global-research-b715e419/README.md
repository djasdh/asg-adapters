# ReportGem 全球研报适配器

适配器 ID：`reportgem-global-research-b715e419`  
平台/服务：ReportGem Global Research（上游 MCP 服务 `https://www.reportgem.com/mcp`）  
适配器身份与平台身份分开：本扩展只通过 `ctx.mcp.call` 只读调用上游 MCP 工具，不复制上游工具列表，也不提供写入能力。

## 业务能力

| 业务能力 | 输入 | 输出 |
| --- | --- | --- |
| 搜索公告与业绩记录候选 | `query` 搜索词；可选 `options.recallLimit` 召回条数，范围 1–20，默认 10 | `{ok, latencyMs, results}`。每条结果包含 `ref` 与单行 `text`，可直接交给对象读取 |
| 读取公告对象的一页原文摘录 | `filing` 引用，可带 `?start_page=N` 或 `?cursor=...` | `{type:"filing", data, links?}` |
| 读取业绩会/会议纪要对象的一页原文摘录 | `earnings` 引用，可带 `?start_page=N` 或 `?cursor=...` | `{type:"earnings", data, links?}` |

对象类型只有两种：

- `filing`：`sec` 或 `china_filing` 来源。
- `earnings`：`meeting` 或 `china_meeting` 来源。

引用格式：

```text
reportgem-global-research-b715e419@filing/<source_type>/<urlencoded_source_id>
reportgem-global-research-b715e419@earnings/<source_type>/<urlencoded_source_id>
reportgem-global-research-b715e419@filing/<source_type>/<urlencoded_source_id>?cursor=<urlencoded_next_cursor>
reportgem-global-research-b715e419@filing/<source_type>/<urlencoded_source_id>?start_page=3
```

`resolve` 返回的 `data` 包含 `kind`、`sourceType`、`sourceId`、`readingMode`、`pageSize` 和 `evidence`。`evidence` 保留上游 `get_evidence` 返回的原始载荷；当上游返回 `has_more=true` 且带 `next_cursor` 时，顶层 `links.next` 给出可冷启动读取下一页的引用。

## 上游工具与中间转换

搜索能力按业务语义合并两个上游检索工具，不逐个暴露上游工具：

| 适配器内部绑定名 | 上游工具 | 用途 |
| --- | --- | --- |
| `reportgem_search_filings` | `search_filings` | 检索 SEC 文件和中国公司公告 |
| `reportgem_search_meetings` | `search_meetings` | 检索全球和中国业绩会、会议纪要 |
| `reportgem_get_evidence` | `get_evidence` | 按 `source_type`、`source_id` 读取带页码的原文摘录 |

搜索时的转换：

1. `query` 原样传给 `search_filings` 和 `search_meetings`。
2. `search_filings` 固定使用 `market="all"`、`form_type="all"`；`search_meetings` 固定使用 `region="all"`、`output_language="en"`。
3. 两个上游调用的 `limit` 都限制在 1–20，结果交替合并、按引用去重后截取到 `recallLimit`。
4. 只接受上游结果中的 `source_type`/`sourceType` 与 `source_id`/`sourceId`，并按来源类型映射为 `filing` 或 `earnings`。来源类型不在支持范围内的记录会跳过。
5. 标题、机构、日期、摘要等字段拼成单行候选文本，输出中不换行，避免被网关拆成多条候选。
6. 搜索失败时返回 `{ok:false, latencyMs, error:{kind:"api", message}}`；若两个上游都无结果且至少一个报错，则按失败返回。

读取时的转换：

1. 从引用路径解析对象类型、来源类型和 `source_id`，并校验类型匹配、编码有效、`source_id` 长度不超过 128。
2. 调用 `get_evidence` 时固定 `reading_mode="sequential"`、`max_passages=6`，不拼装或猜测上游内部 ID。
3. 新读取可带 `start_page`；翻页时只传不可解释的 `cursor`，不自行构造游标。
4. 上游返回的 `next_cursor` 经 URL 编码写入 `links.next.ref`，关联的下一页不预取。
5. 空载荷按 `OBJECT_NOT_FOUND` 报错；401、OAuth、未登录类错误按 `OBJECT_AUTH_REQUIRED` 报错；地址错误按 `OBJECT_INVALID_REF` 报错。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入扩展包，网关加载入口为 `index.mjs`。
2. 将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并到网关配置；不要改动扩展键 `reportgem-global-research-b715e419`。
3. 三个私有 `mcp` 源分别绑定上游原生工具 `search_filings`、`search_meetings`、`get_evidence`，并标记 `adapter_only: true`。
4. 配置环境变量 `REPORTGEM_AUTHORIZATION`，值为可用的 `Authorization` 请求头内容，例如 `Bearer <ReportGem OAuth access_token>`。仓库和配置中不包含实际凭据。

## 凭据与账号条件

- 上游是远程 Streamable HTTP MCP 服务，不是本地 npm 包；不使用 `npx` 或 stdio。
- 根据上游文档，`initialize` 和 `tools/list` 可匿名工作，但工具调用需要 ReportGem 账号的 OAuth 2.0 授权。没有有效授权时，搜索和对象读取都不能成功。
- 上游使用 OAuth 动态客户端注册，访问令牌会过期。本适配器只从网关环境变量读取静态 `Authorization` 头，不实现 OAuth 登录、浏览器授权或令牌刷新；部署方需要保证该环境变量中的访问令牌有效，并在过期后更新。若网关本身需要完整的 OAuth 自动刷新支持，应改用网关提供的 OAuth 配置能力，而不是把长期令牌写入文件。
- 上游按返回资料文字扣减 ReportGem 积分；标题、查询词、URL、空结果和失败结果通常不计费。本适配器不管理积分、套餐或账号权限。

## 未实测情况

- 当前交付未使用真实 ReportGem 账号或访问令牌进行在线调用测试。
- 上游仓库只公开了工具输入 Schema 和返回内容说明，未给出搜索结果的完整 JSON 结构。实现按文档中的“来源类型与 ID”以及 `get_evidence` 的 `source_type`、`source_id` 字段命名读取 `structuredContent` 或文本 JSON，并兼容 `results`、`sources`、`items`、`hits`、`data` 容器；若真实返回字段名或文本格式不同，搜索结果可能为空或需要调整解析。
- 上游说明 `get_evidence` 连续阅读会返回 `has_more` 与 `next_cursor`，但未提供完整响应样例；`links.next` 的生成基于这两个文档字段。
- Manifest 与 README 中的对象示例只展示地址格式；示例中的 SEC accession 与会议数字 ID 未通过真实账号确认，实际使用时应先调用搜索能力取得候选 `ref`，不要把示例当作已验证存在的对象。
- 未验证网关对远程 OAuth 令牌注入、过期处理、上游超时重试和积分不足错误的具体表现。
