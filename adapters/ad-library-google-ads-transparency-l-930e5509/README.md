# Ad Library：Google Ads Transparency 与 LinkedIn Ad Library 公司广告适配器

## 上游与地址

- 适配器 ID：`ad-library-google-ads-transparency-l-930e5509`
- 上游 MCP：Apify 托管的 Streamable HTTP MCP 服务，显示名称为 **Ad Library: Google Ads Transparency & LinkedIn Ads**
- 上游 MCP 地址：`https://mcp.apify.com?tools=gleanery_actors/ad-library-scraper`
- 上游 Actor：`gleanery_actors/ad-library-scraper`
- 项目仓库：`https://github.com/gleanery-works/ad-library-mcp`
- 唯一业务对象：`company`，可按公司名称或网站域名独立寻址，返回该广告主的广告记录。

示例引用：

```text
ad-library-google-ads-transparency-l-930e5509@company=hubspot.com
ad-library-google-ads-transparency-l-930e5509@company=Pipedrive
ad-library-google-ads-transparency-l-930e5509@company=notion.so
```

公司名称含空格、标点或非 ASCII 字符时，需对 `company=` 后的值进行 URL 编码；适配器会解码后原样传给上游。域名与名称不做额外猜测或改写。

## 凭据要求

上游不是免登录公开接口，必须提供有效的 Apify 凭据：

- 在网关运行环境中设置 `APIFY_TOKEN`，值可以是 Apify 账户的 API Token，或从 `agi.apify.com` 购买的预付费、限额 Token。
- `gateway.yaml` 仅使用 `Authorization: "env:APIFY_TOKEN"` 占位，不包含实际凭据。
- 上游也支持浏览器 OAuth，但当前网关绑定只配置 Bearer Token，不实现交互式 OAuth。
- 文档称免费 Apify 账户包含每月额度；按广告条数计费，适配器单次最多请求 50 条广告，可能产生相应费用。请按实际账户政策确认。

没有可用的免凭据实测示例；不要在没有 `APIFY_TOKEN` 的环境中假设能够成功读取。

## 部署

1. 使用提供的 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 部署适配器。
2. 网关需支持 Streamable HTTP MCP 传输、平台提供的 `ctx.mcp.call` 调用方式以及环境变量注入。
3. 在网关环境中配置 `APIFY_TOKEN`。
4. 确保网关到 `https://mcp.apify.com` 的网络可达，并允许约 120 秒的工具调用时间。

`gateway.yaml` 中假定上游暴露的原生工具名为 `gleanery_actors/ad-library-scraper`，与服务器地址的 `tools` 参数一致。若实际网关或上游对工具名做了规范化，需要以 `tools/list` 返回的真实工具名为准。

## 调用链与数据范围

`company` 引用会调用一次上游工具，参数如下：

```json
{
  "advertisers": ["<引用中的公司名称或域名>"],
  "includeDetails": true,
  "omitEmptyFields": true,
  "adTextMaxLength": 300,
  "maxAdsPerAdvertiser": 50,
  "maxItems": 50
}
```

适配器只读取，不调用写操作。返回的 `company` 数据包含：

- `identifier`：解码后的公司名称或域名；
- `advertiserNames`：上游广告记录中出现的广告主名称，去重排序；
- `adCount`：本次返回的广告条数；
- `ads`：上游广告记录，保留标题、文案、素材链接、展示日期、曝光区间、按国家曝光、定向、付款方、广告链接等文档列出的字段。

上游以“每条广告一项”返回；适配器按查询汇总，不虚构公司简介、公司目录 ID 或额外公司字段。若结果为 0 条广告，返回 `OBJECT_NOT_FOUND`；凭据错误或上游鉴权失败返回 `OBJECT_AUTH_REQUIRED`；响应无法识别时返回 `OBJECT_UPSTREAM_ERROR`。

## 分页与限制

- 上游文档未提供稳定的广告分页游标，适配器不会生成不可解析的 `next` 链接。
- 为避免不可控费用和响应体膨胀，单次最多读取 50 条广告；超过部分不会返回。需要更多数据时，应由上层调整调用预算或另行实现明确的分页方案。
- 未实现搜索能力：文档只说明可按广告主查询，以及按 LinkedIn 广告文案 `keywords` 搜索；没有公开的公司目录搜索接口或可用的公司分页结果。因此不伪造搜索能力，也不凭空生成其他公司的引用。
- 未使用 `onlyNewOrUpdated`、`stateKey` 等增量状态参数，因为该适配器是无状态只读对象读取器。
- 不返回个人数据；上游说明会刻意省略 LinkedIn 广告背后员工的个人资料。

## 未实测说明

本适配器依据所给上游 README、工具参数说明与注册信息编写，未在实际 `APIFY_TOKEN` 下连接 `mcp.apify.com` 验证。以下事项需在部署环境中确认：

- 上游实际暴露的原生 MCP 工具名是否为 `gleanery_actors/ad-library-scraper`；
- 真实响应是否确实位于 `structuredContent`，或作为单个 JSON 文本块返回；
- 载荷是广告数组，还是带 `items` 数组的对象；适配器仅接受这两种可验证结构；
- 实际广告记录是否都包含字符串类型的 `platform` 与 `advertiserName`；
- 文档列出的字段类型、空值行为以及 120 秒超时是否足够；
- 免费或预付费 Token 对当前 Actor 的实际权限、配额与计费情况。

若真实响应不符合上述结构，适配器会报错而不会把错误信息或空结果伪装成公司数据。
