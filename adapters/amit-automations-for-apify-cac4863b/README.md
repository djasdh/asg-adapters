# Amit Automations for Apify 只读适配器

## 上游

上游是 Apify 托管的 Amit Automations for Apify MCP 服务：

`https://mcp.apify.com?tools=amitautomations/supplier-inventory-feed-guard,amitautomations/dataset-release-gate,amitautomations/audio-video-transcriber,amitautomations/website-contact-intelligence-pro&telemetry-enabled=false`

该地址预先选择了四个 Apify Actor。本适配器只通过其中的通用只读工具读取已有数据：

- `get-dataset-items`：读取数据集条目，用于 `dataset` 和 `contact`。
- `get-key-value-store-record`：读取键值存储记录，用于 `subtitle`。

适配器不调用四个计费 Actor，不调用 `abort-actor-run` 或其他写操作，不会创建新的 Actor 运行，也不会产生 Actor 调用费用。`supplier-inventory-feed-guard` 的结果未映射为独立对象。

## 地址

所有地址均以 `amit-automations-for-apify-cac4863b@` 开头。

- `contact=<datasetId>/<itemIndex>`：读取指定数据集的第 `itemIndex` 个条目，索引从 0 开始。条目必须包含 `salesEmail` 或 `supportEmail` 属性，否则不视为联系人对象。成功时附带指向同一数据集条目的 `dataset` 链接。
- `dataset=<datasetId>/<itemIndex>`：读取数据集的单个条目，索引从 0 开始。条目若包含 `salesEmail` 或 `supportEmail`，会附带 `contact` 链接。
- `subtitle=<storeId>/<recordKey>`：读取键值存储中的文本记录。第一个 `/` 前是键值存储 ID，之后整体是记录键，因此记录键可以包含 `/`。格式仅按记录键扩展名判断为 `srt`、`vtt` 或 `txt`，其余为 `text`。

清单中的 `sampleDataset01`、`sampleStore01` 和 `captions.srt` 只是格式占位，不是真实记录 ID。适配器不提供搜索能力；调用方需要从 Apify 控制台的运行详情或数据集、键值存储页面取得真实 ID 和记录键。

## 部署

将 `gateway.yaml` 合并到宿主网关的 `search.sources` 和 `extensions` 中即可。传输方式为远端 Streamable HTTP，不需要本地进程或 npm 包。

两个源分别绑定一个只读工具，并设置 `adapter_only: true`，防止绕过对象解析直接暴露上游工具。

## 凭据要求

需要 Apify 账户以及可读取目标数据集和键值存储的访问令牌。`gateway.yaml` 通过环境变量 `APIFY_AUTHORIZATION` 注入请求头，变量值应是完整的 Authorization 值，例如 `Bearer <Apify 访问令牌>`；仓库和片段中不包含实际凭据。

Apify 的交互式客户端可使用 OAuth，但本网关片段只配置了静态请求头，未配置或验证 OAuth 流程。没有凭据时无法读取这些对象；本任务没有可直接匿名读取的公开数据。

## 未实测说明

本适配器未在真实 Apify 账户上实测。上游工具名称来自所给文档；实现按 Apify MCP 的 `get-dataset-items` 参数 `datasetId`、`offset`、`limit` 和 `get-key-value-store-record` 参数 `keyValueStoreId`、`recordKey` 调用。若上游工具 Schema 或返回字段后续变化，需要相应调整。

实现假定数据集工具返回数组或 `{ items: [...] }`，联系人字段位于条目顶层；键值存储工具返回文本、可解析 JSON，或带 `value`/`contentType` 的包装对象。鉴权失败、工具错误、缺失条目、非联系人条目和空字幕都会抛出错误，不会伪造对象或把错误包装成数据。分页没有暴露给调用方：每次读取通过 `offset` 和 `limit: 1` 直接定位一个条目。
