# GattyAgent 香港 SFC 虚拟资产与港交所披露适配器

适配器 ID：`gattyagent-hk-sfc-crypto-hkex-filing-c972a030`

本适配器只通过 `ctx.mcp.call` 只读调用上游 GattyAgent MCP 的三个业务工具，对外提供三个业务对象 `crypto`、`filing`、`pdf`，以及一个搜索入口。平台身份来自上游 MCP 包与网关绑定，适配器身份由本扩展 ID 独立表达。

## 一、业务输入与输出

### 1. `crypto`：SFC VATP 登记记录

地址格式：

```text
gattyagent-hk-sfc-crypto-hkex-filing-c972a030@crypto=<category>/<urlencoded-key>
```

- `category` 必填，取值为 `licensed`（持牌）、`applicants`（申请中）、`closing_down`（结束营业）、`removed`（已撤回申请）、`suspicious`（可疑平台警示）。
- `key` 必填，为平台名、公司名或可唯一命中的查询词，必须 URL 编码。搜索返回的候选会给出精确 `key`。
- 输出为 `type: "crypto"`，`data` 是单条登记记录，含上游原始字段，并补充 `category` 和 `jurisdiction`。

示例：

```text
gattyagent-hk-sfc-crypto-hkex-filing-c972a030@crypto=licensed/OSL
```

上游工具与中间转换：

- 调用 `gatty_sfc_crypto_compliance({ query: key, category })`。
- 上游查询模式会返回 `matches`，其中各列表键为 `licensed`、`applicants`、`closing_down`、`removed_applicants`、`suspicious_platforms`。
- 适配器按 `category` 选择对应列表，并以 `platform_name`、`ce_reference`、`operator_en` 或 `name` 组成的记录键做精确匹配；如果没有精确匹配但该列表只有一条查询结果，则把这条唯一结果视为命中；多条且无法精确匹配时返回 `OBJECT_NOT_FOUND`，不把近似匹配的第一项当作目标。
- 上游错误若包含 `EVM_PRIVATE_KEY`、`x402`、`payment`、HTTP 401/402 等，映射为 `OBJECT_AUTH_REQUIRED`；未找到目标映射为 `OBJECT_NOT_FOUND`。

### 2. `filing`：HKEXnews 指定证券公告报告

地址格式：

```text
gattyagent-hk-sfc-crypto-hkex-filing-c972a030@filing=<stock>[?days=1-365][&limit=1-50][&keyword=<urlencoded>][&lang=en|zh]
```

- `stock` 必填，为港股代码（如 `0700`、`9988`、`00700.HK`）或英文公司名（如 `TENCENT`），需要 URL 编码。
- `days` 默认 90，范围 1–365；`limit` 默认 15，范围 1–50；`lang` 默认 `en`，只允许 `en`/`zh`；`keyword` 默认空。
- 输出为 `type: "filing"`，`data` 是上游返回的公告报告，含规范化后的 `stock_code`、`ticker_hk`、`stock_name`、`total_matched`、`count` 以及 `filings` 数组。每条公告的标题、时间、分类、文件信息和 `pdf_url` 内嵌在 `data.filings` 中，不生成不稳定的单条公告引用。
- 读取公告 PDF 时，由 Agent 根据 `pdf_url` 另建 `pdf` 对象引用，适配器不预取 OCR。

示例：

```text
gattyagent-hk-sfc-crypto-hkex-filing-c972a030@filing=0700
gattyagent-hk-sfc-crypto-hkex-filing-c972a030@filing=0700?days=30&limit=5&lang=zh
```

上游工具与中间转换：

- 直接调用 `gatty_hkex_filings({ stock, days, limit, keyword, lang })`。
- 适配器只校验参数范围并解析上游返回的 `filings` 数组，不自行转换股票内部 ID，也不猜测 PDF 链接。
- 股票代码或名称无法被上游唯一解析时，上游错误映射为 `OBJECT_NOT_FOUND`。

### 3. `pdf`：PDF 文本/扫描件 OCR 结果

地址格式：

```text
gattyagent-hk-sfc-crypto-hkex-filing-c972a030@pdf=<urlencoded-http(s)-pdf-url>[?pages=1-15][&vision=0|1]
```

- URL 必填，必须是公网 `http(s)` 地址，并整体做 URL 编码。
- `pages` 默认 8，范围 1–15；`vision` 默认 `0`，可为 `0`、`1`、`true`、`false`。
- 输出为 `type: "pdf"`，`data` 为上游 OCR 结果，核心字段包括 `url`、`filename`、`extraction_method`、`markdown`、`char_count`，以及可能的页数、哈希和抓取时间。

示例：

```text
gattyagent-hk-sfc-crypto-hkex-filing-c972a030@pdf=https%3A%2F%2Fwww1.hkexnews.hk%2Flistedco%2Flistconews%2Fsehk%2F2026%2F1118%2F2026111800448.pdf
```

上游工具与中间转换：

- 直接调用 `gatty_ocr_pdf({ url, max_pages: pages, force_vision: vision })`。
- 适配器只校验 URL 编码、协议、页数和布尔参数，并把 `pages`/`vision` 转成上游的 `max_pages`/`force_vision`。
- 上游返回缺少 `markdown` 字段时按上游响应异常报错，不把空壳当作文档。

## 二、搜索能力

搜索运行时：

- `engine.group` 固定为 `gateway.search`。
- `engine.name` 与适配器 ID 相同，为 `gattyagent-hk-sfc-crypto-hkex-filing-c972a030`。
- `engine.id` 为 `gateway.search:gattyagent-hk-sfc-crypto-hkex-filing-c972a030`，与 manifest 的 `search_engines[0].id` 一致。

搜索流程：

1. 先调用 `gatty_sfc_crypto_compliance({ query, category: "all" })`，把 `matches` 中各列表的记录转成候选。候选 `ref` 形如：
   - `...@crypto=licensed/OSL`
   - `...@crypto=suspicious/<encoded-name>`
2. 若 SFC 无匹配，再尝试把查询词作为股票代码或英文公司名调用 `gatty_hkex_filings({ stock: query, days: 90, limit: 15, keyword: "", lang: "en" })`。成功解析证券时返回一个 `filing` 候选，其 `ref` 形如：
   - `...@filing=0700?days=90&limit=15&lang=en`
3. 上游明确“未找到/无匹配”时搜索返回 `ok: true` 与空候选数组；付款凭据缺失、上游报错等返回 `ok: false` 和 `error.kind: "api"`。
4. 候选 `text` 经空白折叠为单行；`options.recallLimit` 用于截断 SFC 候选数量，最多 50 条，默认 20 条。

搜索不覆盖 PDF 全文检索；`pdf` 对象只能通过已知 PDF URL 冷启动读取。

## 三、上游工具绑定

| 业务对象/能力 | 上游 MCP 工具 | 网关私有源键 | 主要参数 |
| --- | --- | --- | --- |
| `crypto` | `gatty_sfc_crypto_compliance` | `gattyagent_sfc_crypto` | `query`、`category` |
| `filing` | `gatty_hkex_filings` | `gattyagent_hkex_filings` | `stock`、`days`、`limit`、`keyword`、`lang` |
| `pdf` | `gatty_ocr_pdf` | `gattyagent_ocr_pdf` | `url`、`max_pages`、`force_vision` |
| 搜索 | 同 `crypto` 与 `filing` | 同 `gattyagent_sfc_crypto`、`gattyagent_hkex_filings` | 查询词 |

没有把 `gatty_preview_samples`、监管新闻 feed、通用网页搜索、事实核查、深度研究等上游工具逐一包装成业务能力；HTTP 直连上游 REST 端点也不在本适配器职责内。

网关配置使用 npm 包 `@gattycheng/gatty-agent-mcp@1.3.0` 的 stdio 启动方式，每个原生工具单独绑定一个 MCP 实例，全部列入扩展的 `mcp_sources`。

## 四、部署与凭据要求

1. 网关环境需要 Node.js（上游 Dockerfile 使用 `node:22-alpine`，建议 Node 22）和 `npx`，并能访问 npm 仓库与 `https://api.gattycheng.cloud`。
2. 必须提供环境变量 `EVM_PRIVATE_KEY`，值为一个专用的低余额 Base 网络钱包私钥，用于 stdio 上游桥接器自动完成 x402 USDC 付款。不要使用主钱包私钥。`gateway.yaml` 中只写 `env:EVM_PRIVATE_KEY` 占位，不包含任何实际凭据。
3. 可选环境变量 `GATTY_API_URL` 默认 `https://api.gattycheng.cloud`，本配置未显式覆盖。
4. 上游这三个业务工具都是 x402 付费调用（按上游文档：SFC 约 0.005 USDC、HKEX 约 0.005 USDC、PDF OCR 约 0.015 USDC，实际以调用时上游付款挑战为准）。搜索先查 SFC，必要时再查 HKEX，可能产生两次付费调用。
5. 没有 `EVM_PRIVATE_KEY` 或钱包余额不足时，上游工具会失败；适配器会把付款凭据类错误映射为 `OBJECT_AUTH_REQUIRED`，搜索返回 `ok: false`。远程 Streamable HTTP 上游虽在文档中提到免费试用额度，但本适配器没有依赖该额度，也没有实现无凭据读取路径。
6. 将 `asg-extension.json`、`index.mjs` 放入扩展目录，把 `gateway.yaml` 片段合并到网关配置，注入 `EVM_PRIVATE_KEY` 后重启网关。首次调用时 `npx` 会下载并缓存指定版本的上游包。

## 五、未实测情况与已知边界

- 本次交付未实际调用任何付费上游工具：没有可用钱包私钥，因此 `crypto`、`filing`、`pdf` 与搜索的成功路径、付款流程和真实响应均未做端到端实测。
- 示例地址来自上游文档与测试脚本中的查询样例：`OSL` 是上游明确列出的 SFC 查询样例，`0700` 是上游明确列出的 HKEX 股票代码样例，PDF URL 是上游文档给出的 HKEXnews 示例。未验证这些示例在交付时点的实时登记状态、公告数量或 PDF 可访问性。
- 对象字段结构依据上游仓库源码与管道输出推断；如果实际发布的 1.3.0 包与仓库源码存在字段差异，可能需要按真实响应微调校验逻辑。
- 上游 npm 注册表元数据标注版本为 `1.3.0`，而仓库内 `package.json` 显示 `1.4.1`；本配置固定使用注册表版本 `1.3.0`，首次部署应确认该版本确实包含上述三个工具及对应参数。
- `crypto` 的记录键优先取平台名，其次取 CE 编号或英文运营方名称；若上游同一查询在同一列表返回多条且无法精确命中 `key`，适配器会报 `OBJECT_NOT_FOUND`，不会擅自选择第一条。
- `filing` 对象是“某证券在一段时间窗口内的公告报告”，不是单条公告的稳定对象；单条公告没有独立 ref，只有其 `pdf_url` 可作为 `pdf` 对象的输入。
- 搜索只做 SFC 查询与 HKEX 股票/公司名回退，不检索通用网页，也不对 PDF 做内容搜索。
