# SEC Form D 与 Crypto-ETF 情报适配器

## 身份与上游

- adapterId：`sec-form-d-crypto-etf-intelligence-73430655`
- 上游仓库：`Drax3041-tech/sec-formd-mcp`
- 上游版本：`2.1.1`，登记修订 `5e13975154a177f2e51dbc9b130f1fcde065f9a2`
- 上游平台：`sec-edgar`、`github`
- 远端 MCP 地址：`https://sec-formd-intel.nguyenthanhnam-pye.workers.dev/mcp`
- 传输方式：远端 Streamable HTTP MCP，直接绑定到 ASG 网关，无需本地安装上游 npm 包。

## 部署方法

1. 按 ASG 0.6.2 的扩展安装方式放入 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 对应片段。
2. 将 `gateway.yaml` 中的 `search.sources` 和 `extensions` 合并到网关配置。六个来源键分别绑定一个上游原生工具，均使用远端 MCP 地址。
3. 如需访问付费对象或付费检索，为网关进程设置环境变量 `SEC_FORMD_API_KEY`。该变量只以 `env:SEC_FORMD_API_KEY` 占位出现在配置中，仓库不包含真实密钥。
4. 免费预览和免费样本来源不带凭据头；付费来源通过 `X-API-Key` 发送密钥。

## 凭据与访问条件

上游文档说明：

- `preview_operating_startups` 和 `crypto_filing_delta_sample` 可零凭据调用；免费预览受每 IP 每日 20 次限制。
- `get_formd_filing`、`get_company_formd_history` 标价 0.05 美元，`get_crypto_etf_filings` 标价 0.15 美元，`search_formd_filings` 标价 0.05 美元。
- 上游还支持 x402、Solana 交易凭证或预付费 API Key。本适配器只配置 `X-API-Key`，未实现 x402 或链上支付。
- 未设置 `SEC_FORMD_API_KEY` 时，免费对象仍可使用；付费对象会以鉴权类错误失败，通常映射为 `OBJECT_AUTH_REQUIRED`，具体取决于网关在缺少环境变量时的报错。搜索会尝试付费检索，失败后回退到免费预览与样本。

## 可寻址对象

| 对象 | 地址形式 | 凭据 | 说明 |
|---|---|---|---|
| `formd_preview` | `...@formd_preview=latest` | 不需要 | 最新运营公司 Form D 预览集合，最多 5 条；`items` 指向预览记录。 |
| `formd_preview_filing` | `...@formd_preview_filing=latest` 或 `=<accession>` | 不需要 | 重新读取最新预览并按 accession 匹配。`latest` 指向当前最新可解析记录；accession 仅在仍位于最新 5 条预览中时可读。 |
| `formd_filing` | `...@formd_filing=latest` 或 `=<accession>` | 需要 | `latest` 先取最新预览的 accession，再调用单条完整解析工具；包含 `accessionNumber` 参数。 |
| `company` | `...@company=latest` 或 `=<CIK>` | 需要 | `latest` 先用最新预览的公司 CIK，再读取公司 Form D/D-A 历史与募资增量。 |
| `crypto_delta_sample` | `...@crypto_delta_sample=current` | 不需要 | 免费加密 ETF/数字资产财库 SEC 文件样本、模式、观察名单与加载器信息；样本行内嵌在 `data` 中。 |
| `crypto_etf_latest` | `...@crypto_etf_latest=all` 或 `=asset:BTC` | 需要 | 近期加密 ETF/数字资产财库文件视图，调用 `get_crypto_etf_filings`，最多请求 20 条。 |

`...` 均代表 `sec-form-d-crypto-etf-intelligence-73430655`。清单中的示例使用 `latest`、`current`、`all` 等适配器别名，解析时再向上游获取真实 accession 或 CIK，不预置伪造 ID。单个对象解析失败会抛出带 `OBJECT_INVALID_REF`、`OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED` 或 `OBJECT_UPSTREAM_ERROR` 的错误。

`formd_preview_filing` 的 `links.detail` 指向对应的付费 `formd_filing`，属于业务上的完整解析关联。

## 搜索能力

- 搜索入口：`gateway.search:sec-form-d-crypto-etf-intelligence-73430655`。
- 优先调用上游 `search_formd_filings`，将带 accession 的 Form D/D-A 结果转换为 `formd_filing` 引用。
- 同时或失败时调用免费预览 `preview_operating_startups` 与免费样本 `crypto_filing_delta_sample`，按查询词做不区分大小写的本地匹配。预览命中转换为 `formd_preview_filing` 引用；样本命中指向 `crypto_delta_sample=current`。
- 相同 accession 的付费与免费 Form D 结果会去重；返回数量受 `options.recallLimit` 限制，范围为 1 至 20，默认 5。
- 该搜索不是全量 SEC EDGAR 检索：免费回退只覆盖最新最多 5 条预览和最多 3 条样本；付费部分依赖 `search_formd_filings` 的可用性与凭据。无分页游标。

## 未实测与已知边界

- 本实现仅依据任务提供的 README、`package.json` 和 `src/index.js` 节选编写，未连接真实上游进行实测，也没有使用真实 API Key。
- 节选未给出各 MCP 工具的完整输出 Schema。代码按文档中的工具名与参数调用，并从响应中查找带 `accessionNumber`/`accession_no` 等字段的文件记录数组；若上游实际字段或包装结构不同，对象会报上游响应错误，不会生成空壳记录或伪造引用。
- `get_formd_filing` 使用参数名 `accessionNumber`，`get_company_formd_history` 使用 `cik`；参数名来自文档描述与命名约定，未对真实工具 Schema 验证。
- `crypto_etf_latest` 的 `filings` 包装仅在数组响应时添加；对象响应按上游结构原样返回。未实现独立加密文件详情引用。
- 预览类引用存在时间窗口：从预览集合取得的 accession 可能随上游列表更新而失效，届时返回 `OBJECT_NOT_FOUND`；`latest` 别名始终重新读取当前最新记录。
- 搜索工具返回非结构化文本或错误时，付费部分会失败并依赖免费回退；如果网关在缺失密钥时等待来源超时，搜索延迟可能增加。
- 未绑定或调用任何写操作；仅使用文档列出的只读查询工具。
