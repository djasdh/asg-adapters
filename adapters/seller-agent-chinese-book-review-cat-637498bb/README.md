# Seller Agent 中文书评目录适配器

## 上游

- 服务：Seller Agent — Chinese Book Review Catalog（`io.github.lihaoshall/seller-agent`），版本 `1.2.0`。
- 仓库：<https://github.com/lihaoshall/seller-agent>
- MCP 地址：`https://agent-content-store.sthinking.workers.dev/mcp`
- 传输：Streamable HTTP。
- 适配器 ID：`seller-agent-chinese-book-review-cat-637498bb`。

上游通过 MCP 免费提供中文书评的目录发现元数据。目录当前列出六篇评论，标识为 `review-001` 至 `review-006`。评论全文不通过 MCP 交付，需要另行调用付费 HTTP 接口并完成 x402 支付。

## 提供的对象与能力

### `review`

地址示例：

```text
seller-agent-chinese-book-review-cat-637498bb@review=review-001
```

读取流程：

1. 冷启动调用 `search_library`，以空查询列出公开目录。
2. 从 `structuredContent` 或文本 JSON 中提取带评论标识的记录。
3. 按标识精确匹配并返回上游目录记录。
4. 返回指向同标识 `article` 对象的关联链接，用于读取购买说明。

若上游仅返回自然语言文本列表，适配器会从包含 `review-NNN` 的文本行生成最小记录，并保留原始行于 `listing` 字段。

### `article`

地址示例：

```text
seller-agent-chinese-book-review-cat-637498bb@article=review-003
```

该对象表示**付费全文商品的购买要约与调用说明**，不是书评正文。解析时调用 `get_purchase_instructions`，参数为 `content_id`，并原样返回上游的购买说明。

适配器只读，不调用购买接口、不签名、不发送支付凭证，也不保存任何钱包或私钥。要获得全文，使用者需在上游之外自行完成 x402 支付；价格、网络、代币和收款方以上游实时返回的 `PAYMENT-REQUIRED` 信息为准。文档列出的参考条件为 Base 主网 `eip155:8453`、0.95 USDC。

### 搜索

提供 `gateway.search:seller-agent-chinese-book-review-cat-637498bb`。关键词通过 `search_library` 的查询参数发送，结果映射为 `review` 引用，单行文本为上游目录记录的紧凑 JSON。空查询不用于搜索入口，只用于按标识冷启动读取。

### 未提供的对象

- 未提供 `book` 对象：上游没有独立的书籍读取工具，书籍信息只随评论目录记录返回，因此保留在 `review` 数据内，不构造虚假的书籍标识。
- 未提供全文读取：MCP 工具只返回目录元数据和购买说明，适配器不把购买说明冒充全文。

## 部署

将 `gateway.yaml` 合并到网关配置中。两个 MCP 源实例分别绑定一个原生工具，均使用同一个远端地址：

- `seller_agent_catalog_search` → `search_library`
- `seller_agent_purchase_instructions` → `get_purchase_instructions`

无需本地进程或 npm 包。远端端点若要求额外请求头，请在网关的 `transport.headers` 中按环境变量占位配置；当前文档未要求认证头。

## 凭据要求

- 目录搜索与购买说明读取不需要账号、API Key、钱包或私钥。
- 获取书评全文需要付款能力，可能涉及钱包授权；该能力不属于本适配器，也未在适配器中实现。
- 文件中不包含任何实际凭据。

## 未实测与兼容性说明

- 本文档依据任务提供的仓库节选与对象清单编写，未对线上端点执行实测，也未完成真实支付流程。
- 节选未附上游工具的完整输入、输出 JSON Schema。实现按文档明确的工具名、`content_id` 参数和“空查询列出目录、关键词查询检索”的语义编写；响应解析同时兼容 `structuredContent`、JSON 文本和简单文本列表。若上游实际 Schema 与节选描述有差异，应以线上工具声明为准并补充实测。
- 搜索结果和评论字段以上游返回为准；适配器只保证补齐或覆盖 `id` 字段，不补造缺失的标题、作者、摘要或全文。
