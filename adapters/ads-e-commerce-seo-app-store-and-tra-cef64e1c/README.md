# Apify 电商、应用与旅行数据采集适配器

## 身份与上游

- 适配器 ID：`ads-e-commerce-seo-app-store-and-tra-cef64e1c`
- 上游注册项：`io.github.lavidarossi/apify-scrapers`（Apify / GitHub 平台上的 MCP 服务，不是本适配器身份）
- 上游地址：`https://mcp.apify.com`，通过 `tools` 查询参数选择 `lavidarossi.bv` 的 Actor 工具
- 上游仓库：`https://github.com/lavidarossi/apify-scrapers-plugin`
- 实现方式：远端 Streamable HTTP MCP，单文件 ESM，仅通过 `ctx.mcp.call` 读取数据

## 对象与地址

| 类型 | 地址格式 | 示例 | 说明 |
| --- | --- | --- | --- |
| `store` | `store=shopify:<domain>` | `...@store=shopify:allbirds.com` | 读取 Shopify 店铺公开商品列表 |
| `transcript` | `transcript=youtube:<videoId>` | `...@transcript=youtube:dQw4w9WgXcQ` | 读取 YouTube 视频转录文本 |
| `flight` | `flight=<出发>-<到达>-<YYYY-MM-DD>` | `...@flight=JFK-LHR-2027-03-15` | 读取指定航线与日期的 Google Flights 报价 |
| `pdf` | `pdf=<http(s)-pdf-url>` | `...@pdf=https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf` | 提取公开 PDF 文本 |

航班报价、店铺商品和转录分段属于对应对象的 `data` 字段，不单独生成不可解析的引用。`provides` 为空，本适配器不声明独立搜索能力。

## 部署

将 `gateway.yaml` 中四个 `search.sources` 实例与 `extensions.ads-e-commerce-seo-app-store-and-tra-cef64e1c.mcp_sources` 一并部署。四个实例分别绑定一个 Apify Actor 工具，均指向 `https://mcp.apify.com?tools=...`，超时为 180 秒。

## 凭据要求

- 上游说明允许使用 `Authorization: Bearer <Apify API token>`；不提供令牌时由客户端走 Apify OAuth 登录。
- 网关配置使用 `Authorization: "env:APIFY_TOKEN"`，部署环境必须提供 `APIFY_TOKEN`。无有效令牌时，上游会返回认证错误，适配器将其映射为 `OBJECT_AUTH_REQUIRED`。
- 这些 Actor 按结果计费，Apify 账户需要可用额度。本适配器没有无凭据即可读取的公开示例，也未包含任何实际凭据。

## 未实测情况

- 本环境没有 Apify 令牌，四个对象均未在真实账户中执行端到端读取，示例地址只保证格式可解析。
- 上游工具名按 Apify MCP 动态 Actor 工具的 `--` 命名约定配置为 `lavidarossi.bv--...`；上线前应以实际 `tools/list` 结果核对，如不一致只需调整 `gateway.yaml` 中的 `tool`。
- 输入参数采用各 Actor 的最小字段（`storeUrl`、`url`、`origin/destination/departureDate`）。材料未提供完整输入 Schema，若上游校验字段名不同，需要按实际 Schema 调整 `index.mjs` 中的调用参数；适配器不会在读取失败时伪造数据。
- 输出归一化仅依赖材料中可确认的数组/文本字段；遇到未知响应结构或空文本时会抛出错误，不返回空壳对象。
