# AMZ666 Amazon Research 单源适配器

本适配器把 AMZ666 Amazon Research MCP 中三个只读研究工具映射为 ASG 对象：商品研究数据、分页评论页和 ABA 关键词排名趋势。仅访问以下三个上游工具，不调用账户、兑换或其他写操作。

## 上游与证据

- 上游服务：AMZ666 Amazon Research MCP（`ai.amz666/amz666-mcp`）
- 上游仓库：`https://github.com/amz666-ai/amz666-mcp`
- 远端 Streamable HTTP 地址：`https://open.amz666.ai/mcp`
- 控制台：`https://open.amz666.ai`
- 证据修订：`e90e9788d51205852abd41de6de952f1982c091e`
- 适配器 ID：`amz666-amazon-research-bcc7e975`
- 网关扩展键：`amz666_amazon_research_bcc7e975`

上游平台涵盖 Amazon 与 1688，但本适配器只实现与已知任务对象 `product`、`review`、`trend` 对应的 Amazon 研究能力，不包含 1688 采购对象。

## 对象与地址

所有地址都带适配器前缀。网关分发后，`resolve` 接收前缀之后的部分。

| 对象 | 地址格式 | 实际示例 | 上游工具与参数 |
| --- | --- | --- | --- |
| 商品 | `product=<asin>` | `amz666-amazon-research-bcc7e975@product=B08N5WRWNW` | `get_asin_detail`，参数为 `{asin}` |
| 评论页 | `review=<asin>[:<page>]` | `amz666-amazon-research-bcc7e975@review=B08N5WRWNW`、`amz666-amazon-research-bcc7e975@review=B08N5WRWNW:2` | `get_product_reviews`，参数为 `{asin, page}`；省略页码时为第 1 页 |
| 关键词趋势 | `trend=<url-encoded-keyword>` | `amz666-amazon-research-bcc7e975@trend=wireless%20earbuds` | `get_aba_rank_trend`，参数为 `{keywords: [keyword]}`；每个对象只查询一个精确关键词 |

商品对象会附带 `reviews` 链接，指向同一 ASIN 的第 1 页评论区。评论页的 `data` 保留上游整页响应，评论条目内嵌其中；上游没有给出稳定且可单独寻址的评论 ID，因此不把这些条目拆成独立引用。若当前页返回 10 条评论，会附带 `next` 链接；页码大于 1 时附带 `prev` 链接。由于证据没有给出明确的总数或 `hasMore` 字段，判断是否有下一页采用“满 10 条”的规则，最后一页恰好 10 条时可能多出一个可解析但为空的下一页。趋势对象不生成未经证实的 ASIN 或关键词关联。

## 凭据要求

上游端点要求 API Key，不能匿名读取；证据中没有无需凭据即可成功的公开示例。所有已绑定工具都会消耗账户点数：商品详情 1 点、评论 2 点/页、ABA 趋势 1 点，实际计费以 AMZ666 当前规则为准。

1. 在 `https://open.amz666.ai` 注册并取得 API Key。
2. 设置网关环境变量 `AMZ666_API_KEY`。该变量的值应是完整的请求头值：`Bearer <你的 API Key>`。这里只描述格式，不包含真实凭据。
3. 不要把真实 Key 写入 `gateway.yaml`、代码或版本库。配置中只使用 `env:AMZ666_API_KEY` 占位。

未提供或无效的 Key 通常会被上游拒绝，适配器在错误文本可识别为鉴权问题时返回 `OBJECT_AUTH_REQUIRED`；明确的未找到错误返回 `OBJECT_NOT_FOUND`；其他上游错误或网络错误直接抛出，不伪装成空对象。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 放入 ASG 网关可读取的扩展目录，按现有网关文件合并片段，不要覆盖其他扩展。
2. 在网关进程环境中设置 `AMZ666_API_KEY`。
3. 重启或重载网关，使三个 MCP 源和扩展绑定生效。

无需安装 npm 包或本地启动上游进程：三个源都通过 Streamable HTTP 直连 `https://open.amz666.ai/mcp`，超时为 30 秒。若部署环境需要出站代理或额外 CA 配置，应由网关运行环境提供。

## 未实测与限制

- 未在真实 AMZ666 API Key 下执行端到端调用，不能保证当前账户配额、端点可用性或上游返回字段与本文一致。
- 上游材料只给出工具名称与自然语言说明，没有给出完整的输入 JSON Schema 和输出 JSON 示例。实现使用了 `asin`、`page`、`keywords` 这些字段名，并按常见的 `structuredContent` 或 `content[].text` JSON 解析响应；若实际上游 Schema 的字段名不同，需要按真实接口调整调用参数。
- 评论分页的 `next` 判断采用满页规则，原因见上；没有读取或伪造评论总数。
- 未启用 `provides: ["search"]`：证据没有给出可验证的搜索结果 URL 映射和完整结果字段，无法保证搜索候选引用可解析。
- 未实现其他亚马逊站点选择、评论筛选、Vine/媒体筛选、ABA 多关键词合并、排行榜、Google Trends、1688 采购和 FBA 费用工具。
