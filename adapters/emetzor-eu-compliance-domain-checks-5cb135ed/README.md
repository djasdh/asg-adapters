# EMETZOR 欧盟合规与域名检查适配器

适配器 ID：`emetzor-eu-compliance-domain-checks-5cb135ed`

## 上游与平台

- 发布方：EMETZOR（`rajapdavid/emetzor-compliance-mcp`）。
- 平台与托管：Apify 托管的远程 MCP 服务 `https://mcp.apify.com/`，通过 URL 的 `tools` 参数加载 EMETZOR 工具。
- 上游工具：`signalone-emetzor/bulk-email-security-checker`、`signalone-emetzor/google-shopping-feed-validator`、`signalone-emetzor/website-screenshot-pdf`。
- 平台身份与适配器身份分开：Apify 是运行平台，适配器实现将固定地址映射为对应上游工具的只读调用。

## 可寻址对象

| 对象 | 地址格式 | 示例 | 上游工具 |
|---|---|---|---|
| `email` | `emetzor-eu-compliance-domain-checks-5cb135ed@email=<domain>` | `emetzor-eu-compliance-domain-checks-5cb135ed@email=example.com` | `bulk-email-security-checker` |
| `feed` | `emetzor-eu-compliance-domain-checks-5cb135ed@feed=<feed-url>` | `emetzor-eu-compliance-domain-checks-5cb135ed@feed=https://example.com/feed.xml` | `google-shopping-feed-validator` |
| `screenshot` | `emetzor-eu-compliance-domain-checks-5cb135ed@screenshot=<page-url>` | `emetzor-eu-compliance-domain-checks-5cb135ed@screenshot=https://example.com/` | `website-screenshot-pdf` |

说明：

- `email` 表示域名邮件安全报告，不是邮件正文或邮箱账户。
- `feed` 表示商品 Feed 校验报告，只接受 HTTP(S) 地址。
- `screenshot` 表示网页截图或 PDF 结果，只接受 HTTP(S) 地址；输出形式由上游默认设置决定。
- 域名会转为小写并去掉末尾的点；网页地址会去掉片段部分。
- 返回对象的 `report` 为上游工具返回的结构化结果；若上游只返回数组，则放在 `report.items` 中。
- 每个对象可独立按地址冷启动读取，不依赖搜索、工具列表或历史会话。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 中的对应片段加入 ASG 网关配置。
2. 设置环境变量 `APIFY_TOKEN`。由于网关头部的占位符是 `env:APIFY_TOKEN`，该变量的值需要包含认证方案前缀，例如 `Bearer <你的 Apify API token>`；不要把真实 token 写入仓库或 YAML。
3. 重启或重新加载网关，确认扩展键 `emetzor-eu-compliance-domain-checks-5cb135ed` 及其三个 `mcp_sources` 已生效。

## 凭据与数据条件

- 三个工具都通过 Apify 托管的 MCP 端点访问，必须提供有效的 Apify API token；免费 Apify 账户可获取 token，但实际调用可能按结果计费。
- 上游读取的是公开 DNS、公开网页和用户指定的公开 Feed，但适配器本身不提供免凭据访问。EMETZOR 网站上的免费单次检查页面未通过 `ctx.mcp.call` 暴露，因此不作为本适配器的免凭据示例。
- 缺少或无效凭据时返回 `OBJECT_AUTH_REQUIRED`。
- 仅调用上述三个只读检查工具，不调用写操作，也不提供搜索能力。

## 未实测情况

- 编写时没有可用的 Apify token，因此未进行真实调用；`example.com` 仅用于展示地址格式。
- 上游材料只提供了工具名称、用途和托管地址，没有提供完整的输入、输出 JSON Schema。当前实现按工具用途使用 `domains`、`feedUrl`、`urls` 字段，并以 `structuredContent` 或文本 JSON 解析结果；这些字段和响应包装尚未经过线上验证。
- 部署前应以 Apify 上各工具的实际 Schema 核对参数名、返回结构及超时设置；若上游实际字段不同，需要相应调整后再投入使用。
- 未验证 Apify 实际暴露的工具名是否与 README 中的斜杠形式完全一致；如有规范化命名，应同步修改 `gateway.yaml` 中的 `tool`。
