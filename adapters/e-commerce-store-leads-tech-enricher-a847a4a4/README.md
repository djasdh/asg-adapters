# 电商店铺线索与技术栈增强适配器

## 上游

- 名称：E-Commerce Store Leads & Tech Enricher: Emails, Apps & Pixels
- MCP 注册名：`io.github.jvondev/store-leads-mcp`
- 仓库：`https://github.com/jvondev/store-leads-mcp`
- Apify Actor：`https://apify.com/jvon/store-leads-enricher`
- 远端 MCP 地址：`https://jvon--store-leads-enricher.apify.actor/mcp`
- npm 包：`store-leads-mcp@1.0.0`

适配器只使用上游的两个只读工具：`enrich_store_lead` 与 `qualify_store_leads`，不调用任何写操作。

## 部署

网关片段通过 `npx -y store-leads-mcp@1.0.0` 启动 stdio 服务，需要 Node.js 18+。两个工具分别绑定到独立的上游实例：

- `ecom_store_leads_enrich` → `enrich_store_lead`
- `ecom_store_leads_qualify` → `qualify_store_leads`

上游也提供远端 Streamable HTTP 端点，但该端点同样需要带 Bearer Token 的 `Authorization` 头。本片段固定使用 stdio 与 `APIFY_TOKEN` 环境变量，不在配置中写入实际凭据。

## 凭据要求

必须提供 Apify 控制台中的 `APIFY_TOKEN`。缺少、无效或额度不足时，上游调用会失败：

- `resolve` 在能识别认证错误时抛出 `OBJECT_AUTH_REQUIRED`；
- 搜索返回 `{ ok: false, error: { kind: "auth" 或 "api", ... } }`。

上游没有无需凭据即可读取的公开示例。manifest 中的 `allbirds.com` 仅用于展示引用格式，不代表已实测可用。

## 对象与引用

只声明 `store` 对象，因为上游只能按店铺域名或 URL 独立读取线索：

```text
e-commerce-store-leads-tech-enricher-a847a4a4@store=allbirds.com
```

`resolve` 会把 `store=<domain>` 解析为域名，调用 `enrich_store_lead`，并将上游结果原样放入对象 `data`。读取需要凭据，但已知引用可冷启动解析，不依赖之前的搜索或会话。

邮箱、社交账号和联系人信息是店铺线索中的嵌套数据，上游没有按邮箱或联系人独立查询的接口，因此没有拆成独立对象，也没有生成不可解析的引用。

## 搜索

搜索入口调用 `qualify_store_leads`，把关键词作为 `searchQueries` 数组传入，从返回的 lead 记录中提取店铺域名并生成 `store` 引用。搜索结果是动态店铺线索，需要 `APIFY_TOKEN`。

可选 `options.recallLimit` 控制返回条数，范围为 1 到 25，默认 10。空搜索词会返回输入错误。上游未公开完整的响应 Schema，适配器目前从常见的 `storeUrl`、`store_url`、`url`、`website`、`domain` 等字段以及常见结果数组中提取店铺；如果上游字段名变化，搜索定位可能需要调整。

## 未实测说明

本适配器未使用真实 `APIFY_TOKEN` 对上游进行在线实测，示例域名和查询均未验证实际返回。对象读取与搜索的调用方式、参数和错误处理依据上游 README 与仓库元数据编写；搜索结果的字段提取依据其“按查询发现店铺线索”的文档语义实现，仍需在实际凭据下确认返回结构。
