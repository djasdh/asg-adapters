# StackScan 适配器

## 上游与地址

- 上游：StackScan MCP，提供网站技术栈与域名背后公司的只读查询。
- 托管 MCP 地址：`https://mcp.stackscan.com/mcp`，文档说明使用邮箱登录；本适配器未接入该登录流程。
- 适配器使用上游 npm 包 `@stackscan/mcp-server@0.4.0` 的 stdio 模式，通过网关启动 `npx -y @stackscan/mcp-server@0.4.0`。
- 固定适配器 ID：`com-stackscan-d1616921`。平台信息与适配器身份分离，不把平台名写入对象地址前缀。

## 业务对象

- `company=<domain>`：查询域名背后的公司，调用上游 `lookup_company`。示例：`com-stackscan-d1616921@company=stripe.com`。
- `techstack=<domain>`：查询单个域名使用的技术栈，调用上游 `lookup_domain_technologies`。示例：`com-stackscan-d1616921@techstack=vercel.com`。

地址中的域名会转为小写，并去掉 `http(s)://`、`www.`、路径、查询串和末尾的点。`lookup_domain_technologies` 使用上游默认数量限制，当前不暴露 `limit` 参数。这两个对象均通过已知 ref 直接冷启动读取，不依赖搜索历史、工具列表或会话状态。

## 部署

1. 在网关环境中设置 `STACKSCAN_API_TOKEN` 和 `STACKSCAN_TENANT_ID`；可选设置 `STACKSCAN_SESSION_LOOKUP_CAP` 控制每个上游进程内消耗额度的查询上限。
2. 使用 `gateway.yaml` 中的两个独立 MCP 源分别绑定 `lookup_company` 与 `lookup_domain_technologies`。
3. 网关通过 `env:STACKSCAN_API_TOKEN`、`env:STACKSCAN_TENANT_ID` 占位注入凭据，不在配置文件中写入实际值。

## 凭据与费用

需要 StackScan 账号及工作区凭据：

- `STACKSCAN_API_TOKEN`：必填，来自 StackScan 控制台的 API Tokens 页面。
- `STACKSCAN_TENANT_ID`：必填，同一页面显示的工作区 UUID。
- `STACKSCAN_API_BASE`：可选，默认 `https://api.stackscan.com`。
- `STACKSCAN_SESSION_LOOKUP_CAP`：可选，默认 25。

上述查询每次命中通常消耗 1 个额度；未找到数据不扣额度。`check_credits` 免费，但本适配器未声明对应对象，也未暴露额度查询入口。所有操作均为只读，不调用写操作。

## 解析与错误

- 优先读取上游的 `structuredContent`；如果没有，则尝试把文本内容解析为 JSON，再退化为 `{ text: ... }`。
- 上游对象中出现 `success: false` 或 `ok: false`，或文本明确表示无数据时，返回 `OBJECT_NOT_FOUND`。
- 明确出现令牌、认证或未授权提示时，返回 `OBJECT_AUTH_REQUIRED`。
- 工具错误不会被当作业务对象返回；其他上游失败按读取错误抛出。

## 未实测情况

当前没有可用的 StackScan API 令牌与工作区 ID，因此未实际调用上游，未验证真实返回字段、额度提示文案、无数据文案以及鉴权错误文案。托管地址的邮箱登录流程也未接入和验证。工具名、查询用途与凭据配置依据所提供的 README、包元数据和适配器调用约定实现；若上游实际工具入参字段或返回结构与上述假设不一致，需要在有凭据的环境中核对后调整。
