# release-and-data-qa-687fb40a

## 上游

- 名称：Release and Data QA（注册表 ID：`io.github.defcron/release-data-qa`）
- 仓库：https://github.com/defcron/release-data-qa-mcp
- 上游版本：1.0.2（材料记录 revision `78973f08db23865842a74c8e845f56ce38e7cc27`）
- 服务地址（Streamable HTTP MCP）：https://release-data-qa.defcronyke.workers.dev/mcp
- 服务主页：https://release-data-qa.defcronyke.workers.dev/

## 提供的对象

- `release-and-data-qa-687fb40a@answer=<tool>`：免费 QA 示例答案，来自免费工具 `get_example`。`<tool>` 限于文档列出的五个检查工具名：`reconcile_junit`、`compare_container_indexes`、`reconcile_base_usdc`、`compare_tender_notices`、`compare_musicxml`。每个地址冷启动解析时都会直接调用上游，返回该工具的示例请求、示例结果与 JSON Schema。
- `release-and-data-qa-687fb40a@review=team`：团队评审报价，来自免费 `get_example` 响应中的 `team_review` 字段，包含直接 CAD 报价和匹配的 WURK 托管列表。若 `get_example` 根响应带有 `team_review`，`answer` 对象会通过顶层 `links.review` 指向它。

不提供 `release`、`contract` 对象：上游文档中与发布检查、容器/账本/招标/乐谱比较以及付款合同相关的内容只对应付费比较工具，不能在无付款、无凭据条件下读取，因此未暴露为可调用对象，避免误触发收费调用。

## 部署与绑定

- `gateway.yaml` 仅绑定上游原生工具 `get_example`，键名为 `release_data_qa_get_example`，扩展键为适配器 ID `release-and-data-qa-687fb40a`。
- 传输方式为远端 Streamable HTTP，直连上述 `/mcp` 地址；`timeout_ms` 为 30000。
- 无需安装 npm 包，也无需设置环境变量或请求头。配置中不含任何实际凭据或密钥。

## 凭据与费用

- `get_example` 是免费工具，按上游 README 不需要登录或付费凭据，本适配器只使用它。
- 上游五个比较工具（`reconcile_junit`、`compare_container_indexes`、`reconcile_base_usdc`、`compare_tender_notices`、`compare_musicxml`）是付费、非幂等调用，需通过 x402 V2 在 Base 上支付 USDC（文档标价每次 0.02–0.05 USDC）或走人工付款/浏览器结账；本适配器不调用这些工具，也不假设存在任何可用付款凭据。
- 若后续要接入付费工具，需要由具备 x402 支付能力的客户端或调用方另行授权，当前版本未实现。

## 调用链与参数处理

- `resolve` 只通过 `ctx.mcp.call('get_example', ...)` 访问上游。
- 为兼容上游未在材料中展开的 `get_example` 入参，解析 `answer=<tool>` 时先传入 `{tool}`；若上游返回工具错误，再退回无参 `{}` 并从返回的示例集合中按已知工具名定位。解析 `review=team` 时先传 `{}`；若失败，再用首个已知工具名调用并查找 `team_review`。
- 响应优先读取 `structuredContent`，否则解析首个 JSON 文本块；`isError` 或无法解析为 JSON 对象时抛错，不把错误当作对象返回。
- 上游失败映射为 `OBJECT_UPSTREAM_ERROR`，未知/不存在的地址映射为 `OBJECT_NOT_FOUND` 或 `OBJECT_INVALID_REF`。未发现可用的查询式搜索工具，因此不声明 search 能力，也不提供搜索入口。

## 未实测情况

- 本文档与适配器在离线环境中编写，未对上游 MCP 端点进行真实联网调用，因此没有实测截图或实际返回样本。
- `get_example` 的入参名称、是否允许无参调用、返回 JSON 的具体字段结构，材料中没有给出 Schema；代码按已知工具名、`team_review` 字段和常见示例容器（数组、`examples`、`items`、`example` 及工具标签字段）做了兼容解析。若上游实际字段命名或入参要求不同，可能返回 `OBJECT_NOT_FOUND` 或 `OBJECT_UPSTREAM_ERROR`，需要联调后调整。
- 五个付费比较工具及付款流程未实测，也未接入；其价格和付款条款以服务主页、`/.well-known/x402` 与结账页面当时展示为准。
- 示例地址的可解析性以免费 `get_example` 在线可用为前提；若上游临时不可达或更改接口，失败会以带 `code` 的错误返回。
