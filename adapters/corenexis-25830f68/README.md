# Corenexis API 适配器

## 上游

- 服务：Corenexis API（MCP Registry 名称 `com.corenexis/api`）
- MCP 地址：`https://api.corenexis.com/mcp/server`
- 传输方式：Streamable HTTP
- 源码仓库：https://github.com/Core-Nexis/corenexis-api
- 产品与文档入口：https://api.corenexis.com

## 部署

本适配器不启动本地子进程，直接通过网关连接 Corenexis 的远程 MCP 服务。部署时在网关运行环境中设置：

- `CORENEXIS_API_KEY`：Corenexis 控制台签发的 API Key

网关会将其作为 `x-api-key` 请求头发送给上游。API Key 需在 https://dash.corenexis.com 创建，并按需订阅对应 API。

## 凭据要求

所有上游工具都要求 `x-api-key`，包括该适配器使用的免费额度元数据工具 `corenexis_list_apis` 和邮箱校验工具 `email_validate`。不存在无需凭据即可读取的公开动态数据。缺少、无效或未订阅的 Key 会由上游拒绝，适配器会将可识别的鉴权错误标记为 `OBJECT_AUTH_REQUIRED`。

## 对象与地址

引用格式为 `corenexis-25830f68@<地址>`。

### api

- 地址：`corenexis-25830f68@api=<api slug>`
- 示例：`corenexis-25830f68@api=email-validator`、`corenexis-25830f68@api=image-cdn`
- 读取方式：调用 `corenexis_list_apis`，从返回目录中查找 slug、名称、标识或路径匹配的 API 条目，并原样返回该条目。
- 说明：该调用不消耗付费调用额度，但仍必须提供 API Key。适配器不调用 `corenexis_api_details`，因为节选材料未给出该工具的入参 Schema。

### email

- 地址：`corenexis-25830f68@email=<邮箱地址>`
- 示例：`corenexis-25830f68@email=someone@example.com`
- 读取方式：调用 `email_validate`，入参为 `{"email":"<邮箱地址>"}`，原样返回上游校验结果。
- 说明：地址中的 `@` 可直接书写，也可使用 URL 编码；该调用会消耗一次邮箱校验额度。

## 未开放的能力

节选材料未提供 PDF、图片转换、图片 CDN、二维码/条码等工具的完整入参 Schema，且这些工具生成的是带托管链接的产物，材料中没有按产物标识冷启动查询的读取工具。因此未声明 `pdf`、`image` 等对象，也未调用这些操作工具。

## 未实测说明

本适配器未使用真实 API Key 发起线上请求，所有行为仅依据给出的 README、MCP 服务元数据和工具列表实现。`corenexis_list_apis` 与 `email_validate` 的实际返回字段未在材料中完整展开，因此代码兼容 `structuredContent` 与文本 JSON 两种返回形式，并对 API 目录使用通用标识字段匹配；如上游实际响应结构不同，需要以真实响应为准调整。
