# SinoBridge（闲鱼/Goofish 与阿里拍卖代买）适配器

## 上游与地址

- 上游仓库：`luoxiafeng-1990/sinobridge-mcp`（revision `1bb838f337a3c683e76a7bb12eeaf96cc2cbc114`）。
- 上游 MCP 名称：`io.github.luoxiafeng-1990/china-xianyu-proxy-buying`，版本 `1.1.0`；项目 `package.json` 标注 `sinobridge-mcp` `1.1.3`。
- 远端 Streamable HTTP 地址：`https://trade.highgogo.uk/api/mcp`。
- 适配器标识：`china-xianyu-goofish-ali-auction-pro-a05c57ea`，与上游平台身份分开。

## 已提供对象

仅绑定阅读型工具中无需业务主键、可直接返回固定资料的三个工具，每个工具各对应一个单例对象：

| 对象类型 | 地址示例 | 上游工具 |
| --- | --- | --- |
| `escrow` | `china-xianyu-goofish-ali-auction-pro-a05c57ea@escrow=default` | `get_export_escrow_rules` |
| `guide` | `china-xianyu-goofish-ali-auction-pro-a05c57ea@guide=default` | `list_export_guides` |
| `inspection` | `china-xianyu-goofish-ali-auction-pro-a05c57ea@inspection=default` | `get_sample_inspection_report` |

`resolve` 会调用上游工具并解析 `structuredContent`，若不存在则解析首个文本 content；上游返回错误或空数据时抛出异常。地址不使用默认值以外的主键，避免伪造上游不存在的 ID。

## 部署

将 `gateway.yaml` 片段合入网关配置，确保扩展 `china-xianyu-goofish-ali-auction-pro-a05c57ea` 的 `mcp_sources` 与三个源实例一致。网关通过 HTTP 直连上游，无需本地 npm 进程。

## 凭据要求

上游 README 声明该端点“Public MCP Endpoint (Streamable HTTP JSON-RPC 2.0, No Auth)”，因此当前配置不设置认证头，也不包含实际凭据。若上游后续改为需要认证，应在各源实例的 `transport` 中增加 `headers`，仅使用 `env:NAME` 占位并由部署环境提供密钥。

## 未实测与未覆盖能力

- 当前环境未对远端端点做真实调用验证，上述工具名与用途来自上游 README 的公开说明，实际参数、响应字段和可达性未经实测。
- 因资料未给出 `search_used_vehicles` 的入参与结果结构，也未给出可用于独立寻址的商品 ID/URL 字段，未实现车辆搜索、`estimate_shipping_transit` 目的地区域查询及 `build_proxy_buying_rfq_link`（该工具还会生成 RFQ 链接，本次只做只读资料读取）。未猜测这些接口的参数或返回结构，故 `provides` 为空，不提供搜索入口。
- `guide` 与 `inspection` 的返回可能是列表或含多个样例的复合对象，适配器按原始结构整体放入 `data`，不拆分为无法由已验证地址定位的行内对象。
