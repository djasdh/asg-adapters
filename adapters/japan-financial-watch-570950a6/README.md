# Japan Financial Watch 适配器

## 上游

- 适配器 ID：`japan-financial-watch-570950a6`
- 上游服务：Japan Financial Watch `1.28.1`
- 上游仓库：<https://github.com/andoseiryu-atlassupport/japan-financial-watch>
- MCP 地址：<https://x402-boj-macro-snapshot.vercel.app/mcp>
- 传输方式：远端 Streamable HTTP；不依赖本地 npm 包或本地进程。

## 已提供能力

- `company=<公司标识>`：调用免费的 `japan_finance_status`，以 `summaryOnly: true` 读取公司覆盖与识别信息。支持上游文档列出的精确公司名称、法人番号、EDINET 代码和已覆盖网站域名。
- `earnings=<code>/<docId>/<period>/<metric>`：调用免费的 `japan_finance_status`，读取指定公司、EDINET 文档、报告期和指标的决算状态摘要。`metric` 仅接受文档列出的 `revenue`、`operating_income`、`net_income`。
- `price=<code>/<docId>/<period>/<metric>`：先读取对应决算状态，取得上游返回的 `releaseId`，再调用 `japan_finance_quote` 获取未签名估价。不会签名、扣款或执行购买。
- 搜索：按精确公司名称、法人番号、EDINET 代码或覆盖域名查找公司，返回可解析的 `company` 引用。搜索不提供模糊匹配、行业筛选或财务数值全文检索。

## 部署

将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展目录并启用适配器。网关会启动两个远端 MCP 绑定：`jfw_status` 对应 `japan_finance_status`，`jfw_quote` 对应 `japan_finance_quote`。所有读取都通过 `ctx.mcp.call` 完成。

## 凭据与付费边界

- 本适配器使用的公司状态、决算状态和未签名估价按上游文档属于免费只读能力，不需要 API Key、登录会话或钱包。
- 不调用购买、签名、支付或任何写操作；不读取钱包或私钥。
- 若上游未来对这些工具启用鉴权或返回 402 等错误，适配器会把错误报告给调用方，不会回退到付费操作。
- 文档、代码和配置中不包含任何实际凭据。

## 未实现与未实测

- 本实现依据上游公开 README、固定示例和 MCP 注册信息编写，未在真实网关上联网实测。实际返回字段以运行时的 `structuredContent` 或文本 JSON 为准；若上游返回结构变化，适配器会报告上游响应错误。
- `pdf` 未声明为独立对象：现有材料只说明决算资料有来源页码，没有给出可独立寻址的 PDF URL 格式或稳定提取字段，因此没有猜测 PDF 接口，也没有生成不可解析的 PDF 引用。
- 未实现 `japan_finance_watchlist`、`japan_finance_screen`、批量筛选、分页和付费数据购买。
- `price` 依赖上游在决算状态中返回 `releaseId`；缺失时返回 `OBJECT_NOT_FOUND`。估价结果不是已购买数据，也不构成交易能力。
- 仅当决算地址中的 `code` 可确认属于上游文档列出的公司标识类型时，`earnings` 才会附带 `company` 关联；`2371` 这类东京证券代码示例不自动生成公司关联，以避免生成可能无法解析的链接。
