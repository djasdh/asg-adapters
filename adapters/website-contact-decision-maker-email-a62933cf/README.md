# website-contact-decision-maker-email-a62933cf

这是 Apify 平台工具 **Website Contact & Decision-Maker Email Extractor** 的单源适配器。`website-contact-decision-maker-email-a62933cf` 是 ASG 适配器身份，`apify` 是上游平台身份，二者不要混用。

## 上游与地址

- 上游项目：`deepakshe/website-contact-extractor-mcp-api`
- 上游 Actor：`deepaksheoran172/website-contact-extractor`
- 远端 MCP 地址：`https://mcp.apify.com/?tools=deepaksheoran172/website-contact-extractor`
- 项目页面：`https://apify.com/deepaksheoran172/website-contact-extractor`
- 仓库：`https://github.com/deepakshe/website-contact-extractor-mcp-api`

适配器通过远端 Streamable HTTP MCP 调用单个 Actor 工具。网关中工具名按 Apify Actors MCP Server 的 `owner--actor` 规则写为 `deepaksheoran172--website-contact-extractor`；没有可固定版本的 npm 包证据，因此未改用本地 `npx` 启动。

## 对象与地址

仅提供一个 `contact` 对象，表示一个网站的抓取结果。地址格式：

```text
website-contact-decision-maker-email-a62933cf@contact=<URL 编码的网站地址>
```

示例：

```text
website-contact-decision-maker-email-a62933cf@contact=https%3A%2F%2Fstripe.com
```

`resolve` 会解码并校验 `http/https` 网站地址，调用上游时转换为 `{ "startUrls": ["<网站地址>"] }`。上游返回的记录必须包含有效 `url`；`emails`、`phones` 若存在必须是字符串数组，社交链接字段若存在必须是字符串或 `null`。请求单个网站时通常返回一条记录；若返回多条，则按规范化后的 `url` 匹配，忽略首尾斜杠、片段和 `www.` 前缀差异。

邮箱、电话和社交链接作为联系记录的行内数据返回。上游不支持按邮箱直接查询，也没有为邮箱提供独立 ID，因此没有拆出单独的 `email` 对象，以免生成无法独立解析的引用。

该工具是“按网站 URL 抓取”而非全文搜索，故未声明 `provides: ["search"]`，也没有搜索入口。

## 部署

将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 对应片段部署到 ASG 0.6.2 网关。`gateway.yaml` 中适配器只绑定一个 MCP 源，源键为 `website_contact_extractor_apify`，并放在 `search.sources` 下；`extensions` 中以适配器 ID 引用该源。

远端调用默认超时设为 180 秒，因为上游需要实际抓取目标网站，耗时可能明显长于普通查询。

## 凭据要求

需要 Apify 凭据，不是免登录服务。网关配置只使用环境变量占位，不包含实际凭据：

```text
APIFY_AUTHORIZATION=Bearer <APIFY_TOKEN>
```

`APIFY_TOKEN` 在 Apify Console 中创建。`APIFY_AUTHORIZATION` 需要保存完整的 `Bearer ...` 值，因为 `gateway.yaml` 的 `Authorization` 头直接读取该环境变量。没有凭据时上游会拒绝请求，适配器会抛出 `OBJECT_AUTH_REQUIRED`；不会尝试匿名访问或伪造数据。

## 未实测情况与限制

- 编写时没有可用的 Apify 凭据，因此未实际调用远端 MCP，也未验证真实响应中记录数组的摆放位置。实现兼容 Apify Actors MCP 常见响应：`structuredContent` 直接为数组或包含 `items`、`data`、`results`、`records`、`datasetItems`，以及 `content[].text` 中的 JSON 数组或这些包装对象。
- 工具名 `deepaksheoran172--website-contact-extractor` 依据 Apify Actors MCP Server 的命名规则编写，未在真实会话中核对。如远端实际暴露名称不同，需要同步修改 `gateway.yaml` 的 `tool` 和 `index.mjs` 中的 `TOOL`。
- 未实测网站抓取耗时、配额和计费；上游按 Apify Actor 的计费规则执行，可能产生费用。
- 若请求站点无任何结果，抛出 `OBJECT_NOT_FOUND`；若响应不是可识别的联系人记录结构，抛出 `OBJECT_UPSTREAM_ERROR`；地址编码或格式错误抛出 `OBJECT_INVALID_REF`。
