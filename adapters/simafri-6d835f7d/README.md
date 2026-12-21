# Simafri 适配器（simafri-6d835f7d）

## 上游与地址

- 上游：Simafri 官方 MCP 服务，注册表名称 `com.simafri/website-vps-hosting`。
- 代码仓库：<https://github.com/simafri/simafri-mcp>
- 服务地址：`https://mcp.simafri.com/v1/mcp`
- 传输：Streamable HTTP。
- 证据版本：`b4c07bb780028d5915a9be98ba505a3de394bd3b`。

适配器把 Simafri 账户、Suite 邮箱地址和 Suite 域名映射为可独立寻址的业务对象。实现只调用两个只读原生工具：`suite_account` 和 `suite_domains`，不调用任何写操作。

## 对象与调用方式

| 对象 type | ref 格式 | 上游工具 | 解析方式 |
| --- | --- | --- | --- |
| `user` | `simafri-6d835f7d@user=me` | `suite_account` | 直接返回当前授权账户的账户数据。仅支持固定地址 `me`，不虚构其他用户 ID。 |
| `email` | `simafri-6d835f7d@email=<邮箱地址>` | `suite_domains` | 在返回数据中递归查找与邮箱地址大小写不敏感精确匹配的条目，返回其所属对象。 |
| `domain` | `simafri-6d835f7d@domain=<域名>` | `suite_domains` | 在返回数据中递归查找与域名大小写不敏感精确匹配的条目，返回其所属对象。 |

`email` 和 `domain` 都依赖 `suite_domains` 的当前返回，每次 `resolve` 都会重新读取上游，不依赖缓存、之前的搜索或会话。如果上游把条目作为纯字符串返回，适配器返回 `{ "value": "..." }`；如果返回对象，则原样保留上游字段。

没有声明 `address` 对象：文档没有给出可读取地址对象的独立工具，`suite_address_*` 均为创建或修改操作，邮件正文由另一个 MCP 服务提供。也没有提供搜索：现有文档没有可查证的查询类只读工具。`links` 为空，因为无法保证从邮箱推导出的域名一定能在 `suite_domains` 中解析。

## 凭据要求

Simafri 使用 OAuth 2.1（PKCE）进行授权，由被授权账户持有人在 MCP 客户端中完成。网关片段通过 `Authorization` 请求头传递访问令牌，值来自环境变量 `SIMAFRI_MCP_TOKEN`。

- `SIMAFRI_MCP_TOKEN` 应设置为完整的请求头值，例如 `Bearer <OAuth access token>`，包含 `Bearer` 前缀。
- 令牌需要由外部 OAuth 流程获取并在过期前刷新；本适配器和网关片段不实现 OAuth 登录或刷新。
- 未配置令牌、令牌过期或权限不足时，上游错误会被映射为 `OBJECT_AUTH_REQUIRED`。
- 不同账户角色的权限不同：账户持有人可以管理服务器和邮箱地址，普通成员主要管理网站。能否读取 Suite 账户和域名取决于授权账户的实际权限。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 与网关配置一并部署，扩展键名和 ref 命名空间均为 `simafri-6d835f7d`。
2. 使用 `gateway.yaml` 片段，将 `simafri_suite_account` 和 `simafri_suite_domains` 两个 MCP 源加入网关。
3. 在网关进程环境中设置 `SIMAFRI_MCP_TOKEN`，并确保网关可访问 `https://mcp.simafri.com/v1/mcp`。
4. 通过 ref 直接调用，例如 `simafri-6d835f7d@user=me`，无需先执行搜索或列出工具。

## 错误码

- `OBJECT_INVALID_REF`：ref 格式不支持、`user` 不是 `me`、邮箱或域名格式无效。
- `OBJECT_AUTH_REQUIRED`：未授权、令牌失效、权限不足或上游返回 401/403 类错误。
- `OBJECT_NOT_FOUND`：`suite_domains` 的返回中没有匹配的邮箱或域名条目。
- `OBJECT_UPSTREAM_ERROR`：上游工具报错、网络调用失败、空结果或无法解析的返回内容。

## 未实测情况

本适配器未使用真实 Simafri 账户进行联调，因为环境中没有 OAuth 授权和访问令牌。以下内容依据公开 README 编写但尚未在线验证：

- `suite_account` 与 `suite_domains` 的无参数调用方式及其实际返回结构。
- `suite_domains` 是否同时返回邮箱地址条目；README 将邮箱地址和域名归在同一组工具中，适配器据此从中解析 `email`。如果上游实际只返回域名，`email` 会得到 `OBJECT_NOT_FOUND`，需要依据真实 Schema 调整为上游的邮箱读取工具。
- 上游是否分页以及分页参数。当前实现只解析一次工具返回，没有猜测分页参数。
- OAuth 令牌在网关中的刷新方式；当前仅支持外部提供有效的静态 Bearer 令牌。
