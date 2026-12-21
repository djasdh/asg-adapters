# Capturewren 网页截图与正文

## 上游与地址

- 上游 MCP：`https://mcp.apify.com?tools=cybermax/website-screenshot`
- Apify Actor 页面：`https://apify.com/cybermax/website-screenshot`
- 源码仓库：`https://github.com/CyberMax-tools/product-factory`
- 适配器 ID：`capturewren-website-screenshot-for-a-bcfc0212`
- 网关源实例：`capturewren_website_screenshot`
- 原生工具名：`cybermax/website-screenshot`

该适配器提供一个独立业务对象 `capture`，按网页地址读取一次捕获结果，包括页面最终地址、请求地址、标题、HTTP 状态码、清理后的正文和截图。截图字段可能是图片 URL，也可能是 data URI。上游返回的元数据容器和常见字段别名会在适配器内归一化。

## 引用格式

```text
capturewren-website-screenshot-for-a-bcfc0212@page=<URL编码的http(s)地址>
```

示例：

```text
capturewren-website-screenshot-for-a-bcfc0212@page=https%3A%2F%2Fexample.com%2F
capturewren-website-screenshot-for-a-bcfc0212@page=https%3A%2F%2Fexample.org%2Fdocs%3Flang%3Dzh
```

`page` 后必须是对完整 HTTP(S) 地址做 `encodeURIComponent` 所得的值。适配器会拒绝其他协议和格式错误的地址。该对象没有独立的集合地址，也不提供搜索能力。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入扩展目录。
2. 将 `gateway.yaml` 片段合并到网关配置，确保 `search.sources.capturewren_website_screenshot` 与 `extensions.capturewren-website-screenshot-for-a-bcfc0212` 均存在。
3. 设置环境变量 `APIFY_TOKEN`，重启或重新加载网关。
4. 通过上述引用验证 `capture` 对象。

## 凭据要求

上游要求 Apify API Token，远程 MCP 的 `Authorization` 请求头格式为 `Bearer <apify-api-token>`。`gateway.yaml` 仅使用 `env:APIFY_TOKEN` 占位，不包含实际凭据；环境变量值应提供完整的 `Bearer <apify-api-token>`，除非部署网关时会自动为裸令牌补上前缀。每次捕获会在对应 Apify 账户产生 Actor 运行和截图费用。

该能力不能无凭据读取，没有公开动态数据示例。未提供凭据时，上游错误会映射为 `OBJECT_AUTH_REQUIRED`；其他上游调用或解析失败返回 `OBJECT_FETCH_FAILED`；非法引用返回 `OBJECT_INVALID_REF`。适配器本身只调用一次截图工具，不调用搜索工具和写操作。

## 未实测情况与已知假设

- 本实现仅依据注册表中的远程地址、Actor 标识、描述和仓库信息编写，未使用真实 Apify 凭据进行端到端实测。
- 输入材料未附原生工具的完整输入、输出 Schema。实现假定远程端点暴露的工具名是 `cybermax/website-screenshot`，输入参数为 `{ "url": "..." }`，并兼容 `structuredContent`、JSON 文本内容及图片内容块。
- 若 Apify 实际暴露的工具名或 Actor 输入字段不同，需要按服务端的真实工具定义调整 `gateway.yaml` 的工具名及 `index.mjs` 中的调用参数；截图、标题、状态码和正文的字段别名也可能需要按真实返回补充。
- 尚未验证截图是否受目标站点登录、Cookie、地区限制或反爬策略影响；适配器只接受普通公开 HTTP(S) 地址。
- 未验证不同网关版本对带空格的环境变量值和超时配置的处理；若请求头未被正确解析，应检查部署层注入 `Authorization` 的实际值。
