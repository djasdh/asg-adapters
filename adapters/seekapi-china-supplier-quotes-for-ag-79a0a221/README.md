# SeekAPI 服务价格适配器

## 身份与上游

- 适配器 ID：`seekapi-china-supplier-quotes-for-ag-79a0a221`（清单、目录名和引用前缀均使用该原样 ID）。
- 清单名称：`SeekAPI 服务价格`。SeekAPI 是上游平台身份，适配器身份由上述 ID 区分。
- 上游平台：SeekAPI — China Supplier Quotes for Agents（`io.github.kiddhu/seekapi`）。
- 上游仓库：`https://github.com/kiddhu/seekapi-public`。
- 上游 MCP：`https://api.seekapi.ai/mcp`，Streamable HTTP。
- 固定任务提供的上游版本：`0.1.11`；仓库修订：`7c1d45a0c5e4a6bb56ff8954fcac52817b785d29`。
- 只读范围：适配器只调用 `discover_rfq_basic_v0` 与 `discover_china_supply_check_v0` 两个发现工具。不调用 `prepare_rfq_basic_v0`，不创建订单、不购买、不付款，也不读取需要登录的既有订单。

## 可寻址对象

对象类型为 `price`，引用前缀为适配器 ID：

| ref | 对应上游工具 | 业务含义 |
| --- | --- | --- |
| `seekapi-china-supplier-quotes-for-ag-79a0a221@price=verified_rfq_basic` | `discover_rfq_basic_v0` | SeekAPI Verified RFQ Basic 的当前价格与购买准入发现信息。上游 README 当前说明该服务为一次性 USD 19.90。
| `seekapi-china-supplier-quotes-for-ag-79a0a221@price=china_supply_check` | `discover_china_supply_check_v0` | 可选 China Supply Check 的当前价格、支付方式与准入发现信息。上游 README 当前说明筛查为 USD 2.99，并区分图片 Stripe 与文本/模型 x402 模式。
| `seekapi-china-supplier-quotes-for-ag-79a0a221@price=china_supply_check` | `discover_china_supply_check_v0` | 可选 China Supply Check 的当前价格、支付方式与准入发现信息。上游 README 当前说明筛查为 USD 2.99，并区分图片 Stripe 与文本/模型 x402 模式。

返回结构：

```json
{
  "service": "verified_rfq_basic",
  "name": "SeekAPI Verified RFQ Basic",
  "discovery": {}
}
```

`discovery` 是上游发现工具返回的实时 JSON 对象，代码不硬编码也不改写其中的价格字段。README 中列出的金额只用于说明业务，当前价格、支付方式和准入状态以运行时 `discovery` 为准。

## 搜索

提供网关搜索 `gateway.search:seekapi-china-supplier-quotes-for-ag-79a0a221`，仅按上游文档已知的服务名称与关键词定位：

- `Verified RFQ price`、`RFQ`、`供应商报价` 定位 `verified_rfq_basic`。
- `China Supply Check 价格`、`供应商筛查`、`screening` 定位 `china_supply_check`。
- `SeekAPI 价格`、`费用` 等通用词会同时定位两项服务。
- 没有匹配词时不调用上游并返回空结果；匹配后实际调用对应发现工具，把实时 JSON 压成单行 `text`，结果 `ref` 可直接再次 `resolve`。
- 上游工具错误时返回 `{ ok: false, error: { kind: "api", message } }`；认证类错误保留 `OBJECT_AUTH_REQUIRED` 原因。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 放入以适配器 ID 命名的目录。
2. 将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并到网关配置。
3. 无需本地安装 npm 包或启动子进程；两个源均直连远端 Streamable HTTP MCP。
4. `extensions` 键受网关键名字符限制采用下划线形式 `seekapi_china_supplier_quotes_for_ag_79a0a221`，清单 ID 仍为原样带连字符的适配器 ID。

## 凭据要求

- 按上游 README，两个 `discover_*_v0` 发现工具属于免费 MCP 入口，无需凭据；网关配置中没有认证请求头，也没有任何 `env:` 密钥占位。
- 未实现购买、登录、付款、订单读取或私密 RFQ 交接。若后续调用发现工具时上游返回认证要求，`resolve` 抛出 `OBJECT_AUTH_REQUIRED`，搜索在 `error.message` 中说明。
- 本文件不包含任何实际凭据或令牌。

## 未实测与边界

- 本次生成环境未实际联网调用 `https://api.seekapi.ai/mcp`，未验证线上字段、限流、地区可达性或工具当前可用性。
- 任务材料未给出两个发现工具的完整输入、输出 JSON Schema。实现依据 README 中无需参数的发现调用方式发送 `{}`，并从 `structuredContent` 或 MCP 文本内容中的 JSON 对象读取结果；若线上要求额外参数或返回结构变化，应按官方最新 Schema 调整。
- 为遵守“只通过 `ctx.mcp.call` 访问上游”，未使用 README 中的 `sample.json`、商业事实 JSON 或其它直接 HTTP 地址；历史样例也不作为当前报价返回。
- 搜索不会访问付费检查或付费 RFQ 内容，只返回免费发现工具公开的当前准入与价格信息。
