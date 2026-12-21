# Suprsonic 适配器

## 上游与地址

- 上游服务：Suprsonic MCP，托管地址为 `https://suprsonic.ai/v1/mcp`，使用 Streamable HTTP。
- 仓库与注册信息：`O-mega-Enterprise/suprsonic-mcp`；注册表 server 版本为 `0.3.5`，所给 `package.json` 显示 `0.3.6`。本适配器只通过托管地址调用，不安装 npm 包。
- 本适配器 ID：`suprsonic-5db8a478`。

## 提供的能力

- `company=<domain>`：调用 `companies`，按公司域名查询公司资料。
- `email=<address>`：调用 `email-verify`，按邮箱地址查询邮箱验证或可达性结果。
- `page=<base64url(url)>`：调用 `scrape`，按 URL 抓取网页内容。编码为无填充 base64url，因此结果 URL 可以编码进引用，无需依赖之前的搜索或会话。
- 搜索：调用 `search`，把返回结果里的 HTTP(S) URL 转为 `page` 引用，并返回单行标题和摘要。

所有引用都是冷启动可解析的。示例地址只示范格式，例如 `suprsonic-5db8a478@company=stripe.com`、`suprsonic-5db8a478@email=contact@stripe.com`、`suprsonic-5db8a478@page=aHR0cHM6Ly9leGFtcGxlLmNvbS8`。

## 部署

将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 扩展目录并加载网关配置。适配器自身没有第三方依赖。`gateway.yaml` 将四个只读原生工具分别绑定为 MCP 来源，全部指向同一个上游地址。

## 凭据要求

上游不是匿名可读服务。需要设置环境变量 `SUPRSONIC_API_KEY`，值为 Suprsonic 控制台签发的 `omk_...` API 密钥，网关会把它放在 `x-api-key` 请求头中。密钥可在 https://suprsonic.ai/get-api-key 获取。调用会消耗账户额度；密钥缺失、额度不足、限额或权限问题可能导致 `OBJECT_AUTH_REQUIRED` 或其他读取失败。交互式 OAuth 登录没有在本网关配置中实现，这里使用 API 密钥方式。

## 未实测与边界

当前没有可用的 Suprsonic API 密钥，因此未对线上工具调用、实时响应结构、额度扣费和具体字段做实测；工具参数按仓库说明中的域名、邮箱地址、URL 和查询词构造。搜索结果解析兼容顶层数组及 `results`、`items`、`organic_results`、`organicResults`、`web_results`、`web.results` 等常见承载位置，没有可用 URL 的条目会被跳过。

未声明 `screenshot`、`access-token`、`api` 对象：所给节选中没有可核验的只读截图工具名与参数，访问令牌和 API 凭据属于敏感认证信息，不作为业务对象暴露。仅绑定 `search`、`companies`、`email-verify`、`scrape` 这些只读工具，不调用短信、发送或其他写操作。
