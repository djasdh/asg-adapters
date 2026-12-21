# Hyperping 项目状态适配器

本适配器只读访问 Hyperping 托管的远端 MCP 服务，提供项目当前状态摘要，包括 `up`、`down`、`paused` 三类监控计数。它不提供搜索、监控详情、事件、状态页或任何写操作。

## 上游与地址

- 上游：`com.hyperping/hyperping`，工具名 `get_status_summary`。
- 默认端点：`https://api.hyperping.io/v1/mcp`。
- 欧洲区端点：`https://api.eu.hyperping.io/v1/mcp`。若项目位于欧洲区，需要把 `gateway.yaml` 中的 URL 改为该地址。
- 适配器对象地址：`com-hyperping-hyperping-5df2cda4@project=current`。

`project=current` 表示当前凭据所绑定项目，不是上游项目 UUID，也不需要用户提供监控或项目 ID。解析结果直接来自 `get_status_summary`，并校验返回的 `up`、`down`、`paused` 为非负整数。

## 部署与网关

1. 部署 `index.mjs`，并使用 `asg-extension.json` 作为扩展清单。
2. 将 `gateway.yaml` 中的源和扩展配置合并到网关配置。
3. 网关通过 `hyperping_project_status` 源调用上游只读工具 `get_status_summary`。

`gateway.yaml` 中的请求头使用 `env:HYPERPING_AUTHORIZATION` 占位。运行网关的环境需要设置 `HYPERPING_AUTHORIZATION`，其值应为完整的 HTTP 请求头值：`Bearer <项目 API Key>`。不要把实际密钥写入清单、YAML、代码或仓库。

## 凭据与前置条件

- 需要在 Hyperping 创建项目 API Key，并优先授予只读权限。
- 账户需要处于有效试用期，或具备 Essentials、Pro 或 Business 计划。
- 上游文档还支持交互式 OAuth 2.1，但本网关配置使用固定请求头，因此未实现交互式 OAuth 流程。
- 如果使用欧洲区项目，除更换 URL 外，还需使用该区域对应的凭据。

## 验证与未实测说明

本实现仅依据公开说明和工具名称编写，未在真实 Hyperping 账户上实测。上游返回被假定为包含 `up`、`down`、`paused` 的 JSON 对象，可能位于 MCP 的 `structuredContent` 或文本内容中；若实际 Schema 不同，解析会返回 `OBJECT_INVALID_RESPONSE`。认证失败会返回 `OBJECT_AUTH_REQUIRED`，调用失败会返回 `OBJECT_READ_FAILED`，无效对象地址会返回 `OBJECT_INVALID_REF`。
