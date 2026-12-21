# With Postage — USPS 信件与挂号信适配器

## 上游与地址

- 适配器 ID：`with-postage-usps-letters-and-certif-6a223ea8`
- 上游 MCP：`https://withpostage.com/mcp`（Streamable HTTP，远端托管，无需本地安装包）
- 依据证据：上游 MCP 注册信息与仓库 README。README 明确列出工具 `get_mailing_options`，并提供公开报价字段 `priceCents`、服务键 `first_class`、`certified`、`certified_receipt`、`minimumDepositCents`、`receiptDifferenceCents`、`unavailable`、`url`、`editorUrl`、`uploadUrl`、`workflow.agentCanCreateDraft`。
- 适配器只调用 `get_mailing_options` 读取报价，不调用创建草稿、上传、付款、查订单等写操作。

## 可寻址对象

- `with-postage-usps-letters-and-certif-6a223ea8@price=first_class`：First-Class Mail 报价。
- `with-postage-usps-letters-and-certif-6a223ea8@price=certified`：Certified Mail 报价。
- `with-postage-usps-letters-and-certif-6a223ea8@price=certified_receipt`：带 Electronic Return Receipt 的 Certified Mail 报价。
- `with-postage-usps-letters-and-certif-6a223ea8@collection=mailing_prices`：当前可用报价集合，条目引用上述 `price` 对象。

`price` 返回 `service`、`name`、`priceCents`、`currency`、`available`，并在上游提供时附带 `url`、`editorUrl`、`uploadUrl`、`minimumDepositCents`、`receiptDifferenceCents`、`agentCanCreateDraft`。报价按 1–5 页黑白单封信总价计，不按页数相乘；上游缺失或不可用的服务返回 `OBJECT_NOT_FOUND`。地址格式错误返回 `OBJECT_INVALID_REF`。

## 搜索

提供 `gateway.search:with-postage-usps-letters-and-certif-6a223ea8` 搜索引擎：实时调用 `get_mailing_options`，按服务关键词（First-Class/平信、Certified/挂号、回执/签收/Return Receipt 等）筛选可用报价，返回单行 `text` 与 `ref`；通用词（如 USPS、letter、price）未命中具体服务时返回全部可用报价。结果中的 `ref` 均可在同一适配器内直接 `resolve`。

## 部署

将 `index.mjs`、`asg-extension.json` 与 `gateway.yaml` 中的 `search.sources`、`extensions` 片段合并到网关配置。远端传输无需 `npx`、本地进程或额外依赖。

若部署策略要求只暴露报价能力，可把上游地址改为 README 提到的只读端点 `https://withpostage.com/mcp/read-only`；当前配置采用注册信息给出的标准端点 `https://withpostage.com/mcp`，并且只调用只读工具。

## 凭据要求

README 明确说明查询报价无需账号、API key 或预付费余额，因此 `gateway.yaml` 未配置任何认证头或密钥占位。若上游日后要求认证，工具错误会原样转为读取失败；届时再按网关约定使用 `env:NAME` 占位，不要写入实际凭据。

## 未实测情况

- 本次交付未连接真实上游执行调用；`get_mailing_options` 的无参调用方式、返回容器结构及字段位置依据 README 与注册信息推断，实现按已知服务键和 `priceCents` 字段做容错查找。
- 若真实响应结构与文档不同（例如服务价格不在可识别的对象/数组中），适配器会抛出“无法解析上游返回的 USPS 服务价格”，需要按实际响应修正解析器。
- 上游报价为动态数据，README 中的示例金额不作为固定值；模板列表、草稿创建、草稿状态查询等工具未在证据中给出名称与 Schema，故未实现。
- 搜索为对三种已知 USPS 服务的实时报价筛选，不代表上游提供全文检索或模板搜索。
