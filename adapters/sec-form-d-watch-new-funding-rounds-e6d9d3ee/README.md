# SEC Form D 新融资观察适配器

## 上游与地址

- 适配器 ID：`sec-form-d-watch-new-funding-rounds-e6d9d3ee`
- 上游 MCP：`https://mcp.apify.com?tools=jacob-droid/sec-form-d-watch`
- 上游工具：`jacob-droid--sec-form-d-watch`
- 上游项目：`jacob29-droid/public-data-watch-mcp`，固定修订 `ce606e34877b4ba7f35666091a35858cd5332800`
- 数据来源：美国 SEC EDGAR 的 Form D（Regulation D 私募发行）申报，经 Apify Actor 封装。平台是 SEC EDGAR、GitHub、Apify；适配器身份是上述适配器 ID，两者不混用。

## 可用对象

仅提供一个可独立寻址的业务对象：

```text
sec-form-d-watch-new-funding-rounds-e6d9d3ee@form=D
```

该地址调用一次 Form D Watch 工具，返回一组内嵌的近期申报记录，字段来自上游文档：`companyName`、`totalAmountSold`、`totalOfferingAmount`、`industryGroup`、`street`、`city`、`state`、`phone`、`executives`、`yearOfIncorporation`、`filedDate`、`filingUrl`。记录要求至少包含非空的 `companyName` 和 `filingUrl`，否则不作为有效记录返回。

未提供 `company`、`filing` 的独立地址，也未提供搜索入口。原因是现有证据只证明工具会返回一组申报及其字段，没有给出单个公司或单份申报的稳定查询接口，也没有提供可用于独立地址的真实公司名或申报标识；因此不根据不完整信息猜测查询参数或伪造示例。

## 部署

将 `index.mjs` 作为单文件 ESM 入口，`gateway.yaml` 中的 `sec_form_d_watch_filings` 绑定上游工具。远程连接使用 Streamable HTTP，超时设置为 60 秒，以适应 Apify Actor 启动和读取耗时。

## 凭据要求

上游位于 Apify 托管 MCP。它支持两种方式：

1. 在支持 OAuth 的 MCP 客户端中首次使用时登录 Apify，无需在配置中写入令牌。
2. 使用 Apify API token，通过 `Authorization: Bearer <token>` 请求头访问。

网关片段使用环境变量占位 `env:APIFY_TOKEN`，变量值应填写完整的请求头值 `Bearer <你的 Apify API token>`。仓库中不包含任何实际凭据。没有凭据时，该远程源无法正常完成调用。按上游文档，该工具按返回的申报条数计费，需要可用的 Apify 账户；未验证是否存在免费额度或无需付费的调用方式。

## 未实测情况与限制

- 没有实际连接上游执行调用；当前环境没有提供凭据，也没有提供工具的完整输入 Schema 或真实响应样本。
- 实现按文档以空参数 `{}` 调用工具，使用其默认行为读取近期申报；没有传递州、行业、金额、关键词、是否包含修订或 `watchId` 等筛选参数，因为证据未给出这些参数的准确名称和类型。
- 不实现 watch 增量语义；每次读取都是对工具默认结果的独立调用，结果可能受上游默认时间窗口或条数限制影响。
- 响应解析兼容 `structuredContent`、文本 JSON、顶层数组以及 `items`、`filings`、`results`、`data` 包装数组，但上游真实包装形式未实测。若上游返回的不是这些形态，适配器会报错而不是构造空数据。
- 不提供分页和搜索；不生成公司、单份申报或外部 URL 的网关引用。上游返回的 `filingUrl` 仅作为记录字段保留。
- 仅执行只读工具调用，不调用任何写操作。
