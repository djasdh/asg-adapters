# Obsidian Matrix 网站检查适配器

## 身份与上游

- 上游平台：Obsidian Matrix LLC 的托管网站检查服务。
- 适配器 ID：`obsidian-matrix-website-check-9fcd00b2`。
- 上游仓库：`ObsidianMatrixLLC/obsidian-matrix-website-check`，固定修订 `9269a2df8298fad00702b20616f63097ec3bcf12`。
- MCP 地址：`https://audit.obsidianmatrixllc.com/mcp`。
- 传输方式：Streamable HTTP，直连远端托管服务，不需要在本地启动上游进程。

## 对象与工具

本适配器只读，且只绑定材料中明确列出的两个免费工具：

- `free_website_check`：对公开网站首页执行九项检查。对应对象 `website_check`，地址格式为 `obsidian-matrix-website-check-9fcd00b2@website_check=<域名或目标地址>`，例如 `obsidian-matrix-website-check-9fcd00b2@website_check=example-roofing.com`。
- `list_plans`：读取方案、价格和注册页面。对应对象 `plans`，地址固定为 `obsidian-matrix-website-check-9fcd00b2@plans=current`。

支付、购买和商业审计相关工具未绑定。A2A 接口不在此适配器的调用范围内。没有声明搜索能力，因为上游证据没有提供可按关键词检索的业务对象。

## 凭据要求

材料说明免费检查无需账号、密钥或付款，配置中也未设置认证请求头。如果上游以后要求认证或改变访问策略，需要由部署方通过环境变量注入相应请求头，本适配器不包含任何实际凭据。

## 部署

将本目录中的 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明交给 ASG 网关部署，并把 `gateway.yaml` 的 `search.sources` 与 `extensions` 片段合并到网关配置中。两个上游工具分别绑定为独立源：

- `obsidian_matrix_website_check_free_website_check`
- `obsidian_matrix_website_check_list_plans`

实现只通过 `ctx.mcp.call` 访问上游。上游结果优先读取 `structuredContent`；若不存在，则尝试从文本内容中解析 JSON 对象。无法得到对象数据或上游返回错误时，适配器抛出 `UPSTREAM_ERROR`；地址格式或对象类型不合法时抛出 `OBJECT_INVALID_REF`。

## 未实测事项

当前环境未实际连接上游，也未执行真实检查或方案查询。因此，两个工具的实际返回字段、超时表现、限流行为，以及上游对无效目标的错误形式均未验证。适配器不会猜测或改写业务字段，只校验返回的是非数组对象并原样透传。`plans` 只支持 `current` 单例地址，没有为具体方案虚构独立 ID。
