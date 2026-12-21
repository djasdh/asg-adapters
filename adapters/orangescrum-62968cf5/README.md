# Orangescrum 适配器（orangescrum-62968cf5）

## 上游

- 上游服务：Orangescrum 官方 MCP Server（`com.orangescrum/orangescrum-mcp-server`，版本 1.1.0）
- 代码仓库：https://github.com/Orangescrum/orangescrum-mcp-server
- 使用说明：https://helpdesk.orangescrum.com/guide/mcp/introduction
- MCP 端点：`https://mcp.orangescrum.com/mcp/partner`
- 传输方式：Streamable HTTP，官方说明使用 OAuth 2.1 + PKCE

本适配器是独立于 Orangescrum 平台的 ASG 适配器实例，适配器 ID 为 `orangescrum-62968cf5`。

## 提供的对象

| 对象类型 | 引用格式 | 读取动作 |
| --- | --- | --- |
| project | `orangescrum-62968cf5@project=<id>` | `get_project` |
| release | `orangescrum-62968cf5@release=<id>` | `get_release` |
| task | `orangescrum-62968cf5@task=<id>` | `get_task` |
| user | `orangescrum-62968cf5@user=<id>` | `get_user` |

引用中的 `<id>` 会原样用于冷启动读取；纯数字且处于安全整数范围内时转换为数字，其他 ID 以字符串传递。适配器只执行读取操作，不调用创建、更新或删除工具，也不会为对象伪造关联或 `links`。

示例地址中的 `1` 仅表示 ID 格式，实际部署时必须替换为当前登录工作区中真实存在的项目、发布、任务或用户 ID。

## 部署与网关配置

1. 将 `asg-extension.json`、`index.mjs` 放入适配器目录。
2. 将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并到实际网关配置。
3. 网关通过远端 HTTP 访问 Orangescrum MCP 端点，不需要本地安装或启动上游进程。

适配器默认调用与对象同名的详情工具，参数分别为 `project_id`、`release_id`、`task_id`、`user_id`。材料中的 README 节选没有列出完整 `tools/list` 或各工具的参数 Schema；以上工具名和参数名属于未实测绑定，部署前应通过真实 MCP 服务的 `tools/list` 和工具 Schema 核对，必要时同步调整 `gateway.yaml` 与 `index.mjs`。

## 凭据与认证要求

- 未发现可匿名读取该项目、任务、发布或用户数据的方式，所有对象读取都需要已登录的 Orangescrum 工作区授权。
- 上游官方入口使用 OAuth 2.1 + PKCE。本适配器不执行交互式登录、不保存客户端密钥，也不实现刷新令牌流程。
- 网关配置通过环境变量 `ORANGESCRUM_AUTHORIZATION` 传入完整的 `Authorization` 头值，通常应为 `Bearer <OAuth access token>`。令牌需在网关之外通过 Orangescrum 支持的 OAuth 流程获取。
- 未设置令牌、令牌过期或无权限时，上游错误会映射为 `OBJECT_AUTH_REQUIRED`。
- 不得把实际访问令牌、刷新令牌或客户端密钥写入仓库、`gateway.yaml` 或 README。

## 解析与错误处理

`ctx.mcp.call` 的 `structuredContent` 会被优先读取；没有时尝试解析首个或合并后的文本内容中的 JSON。常见包装层 `project`/`release`/`task`/`user`、`data`、`result` 会被展开，空对象或非对象结果不会作为有效对象返回。

- 无法识别的地址：`OBJECT_INVALID_REF`
- 上游明确未找到或返回空内容：`OBJECT_NOT_FOUND`
- 401/403 或认证相关错误：`OBJECT_AUTH_REQUIRED`
- 其他上游调用或解析失败：`OBJECT_UPSTREAM_ERROR`

## 未实测情况

当前没有 Orangescrum 工作区账号、OAuth 访问令牌或可用的联网实测条件，因此以下内容均未通过真实端点验证：

- `get_project`、`get_release`、`get_task`、`get_user` 及其参数名是否与真实服务一致；
- 详情响应是否使用 `structuredContent`、纯文本 JSON、包装字段或其他结构；
- 对象 ID 的具体类型与格式；
- 未找到、无权限、令牌过期等错误的实际状态码和错误文本；
- 上游是否要求额外请求头、特定工作区选择或额外初始化步骤。

未实现搜索、列表分页、关联对象展开、写入操作及 OAuth 登录流程。
