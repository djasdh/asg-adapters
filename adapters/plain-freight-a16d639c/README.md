# plain-freight-a16d639c

## 上游与地址

- 上游：Plain Freight MCP，托管于 `https://plainfreight.com/api/mcp`，Streamable HTTP，无状态。
- 仓库：`https://github.com/plainfreight-com/plainfreight-mcp`，固定版本 `1.0.0`，上游仓库修订 `13bebb31816b2f621c41ca180b8d9f2d3d9db620`。
- 适配器只封装只读工具 `estimate_price` 和 `track_shipment`，不调用会记录询价请求的 `generate_offer`。

## 对象与调用链

- `price`：地址格式为 `plain-freight-a16d639c@price?weight_kg=...`，可附带 `product`、箱体长宽高、箱数和 `total_cbm`。适配器校验参数后调用 `plain_freight_estimate_price`，返回上游的粗略门到门 DDP 估算，不生成正式报价或报价记录。若上游标记 `needs_review`，按文档价格被有意保留，适配器抛出 `OBJECT_UNAVAILABLE`，不会向用户展示价格。
- `shipment`：地址格式为 `plain-freight-a16d639c@shipment=<追踪令牌>`，也支持在地址中放入经 URL 编码的 `https://plainfreight.com/track/<令牌>`。适配器提取令牌后调用 `plain_freight_track_shipment`。令牌无效或货件不存在时抛出 `OBJECT_NOT_FOUND`。
- 示例 `plain-freight-a16d639c@shipment=YOUR_TRACKING_TOKEN` 只是格式占位符，不是真实货件令牌。只有持有真实追踪链接或令牌的人才能构造可成功读取的货件引用。

## 部署

将 `gateway.yaml` 片段并入网关配置即可。两个上游工具都通过远程 HTTP 访问，无需安装 npm 包或启动本地进程；每个原生工具绑定一个独立源实例，并放入扩展的 `mcp_sources`。适配器不提供搜索能力。

## 凭据要求

- `estimate_price` 无需 API Key、注册或邮箱；公开示例 `plain-freight-a16d639c@price?weight_kg=1` 按上游文档可直接读取，前提是货物不需要人工审核。
- `track_shipment` 不需要单独配置密钥，但追踪令牌本身就是读取凭据，由调用方通过对象地址传入；网关配置中不保存任何令牌。
- 上游对 `generate_offer` 有频率限制，本适配器不调用它。

## 未实测情况

本次交付未连接线上 MCP 端点进行实测。已验证的实现依据仅为上游 README 和服务器清单：工具名称、参数名称、远程地址、无凭据公开读取、追踪令牌即凭据、追踪链接格式及 `needs_review` 行为。上游未提供完整响应 Schema，因此适配器不臆造具体价格或货件字段，直接透传上游结构化结果；若上游仅返回纯文本，则包装为 `{ text }`。货件追踪没有可用的真实令牌用于成功路径测试。
