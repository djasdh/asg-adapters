# Fishpond 公司情报适配器

适配器 ID：`fishpond-company-intel-10c901d2`。上游平台是 Apify 托管的 Fishpond Company Intel MCP，适配器身份与平台身份分开。

## 上游与地址

- MCP 地址：`https://mcp.apify.com/?tools=agent-ready/website-company-profile,agent-ready/company-jobs,agent-ready/website-contact-details,agent-ready/business-registry-check`
- 上游仓库：`https://github.com/Pixelmaker2026/fishpond-tools`
- 传输：远端 Streamable HTTP。
- 本适配器使用两个上游工具：`website-company-profile` 与 `website-contact-details`。`company-jobs` 和 `business-registry-check` 因缺少可核实的输入参数与结果结构，未映射为对象。

## 对象与引用

引用只使用公司官网域名，可冷启动读取，不依赖之前搜索或会话：

- `fishpond-company-intel-10c901d2@company=apify.com`：汇总对象，同时读取公司档案和公开联系方式，并链接到下面两个对象。
- `fishpond-company-intel-10c901d2@profile=apify.com`：官网公司档案。
- `fishpond-company-intel-10c901d2@contact=apify.com`：官网公开联系方式集合。

`company` 每次解析会调用上游两次，`profile` 和 `contact` 各调用一次。域名会统一转为 `https://<域名>` 后作为 `urls: [网站]` 传给上游。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 片段接入 ASG 网关。
2. 上游为远端服务，不需要本地启动 MCP 进程。
3. 在网关运行环境设置 `APIFY_TOKEN`。`gateway.yaml` 仅通过 `env:APIFY_TOKEN` 引用，不包含实际凭据。

## 凭据与费用

- 上游必需 Apify Bearer Token，缺失或无效时会返回鉴权错误，适配器映射为 `OBJECT_AUTH_REQUIRED`。
- 令牌从 Apify Console 的 Settings → API & Integrations 获取。
- 上游按成功结果计费，失败免费；公司汇总对象会分别调用档案与联系方式两个 Actor，可能产生两项费用。具体单价以上游页面为准。
- 没有无凭据即可读取的公开示例。

## 未实测与假设

- 当前环境没有 Apify 凭据，未对上游进行实际联网调用。
- 工具名按 Apify MCP 以 Actor 名暴露工具的规则配置为 `website-company-profile` 和 `website-contact-details`。
- 输入字段按同系列 Fishpond 工具的网站批量参数约定使用 `urls` 数组；若上游实际要求其他字段，需要在调用层调整。
- 结果解析兼容 MCP `structuredContent`、JSON 文本，以及 `items`、`results`、`data`、`output`、`datasetItems` 数组包装；返回对象会原样保留上游字段并补充规范的 `website`。上游字段名未做臆测性改写。
- 未实现搜索能力：上游材料只证明可按网站读取，不证明存在关键词搜索接口。
