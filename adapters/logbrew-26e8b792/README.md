# LogBrew 适配器

## 上游与地址

- 上游：LogBrew MCP，仓库 `LogBrewCo/mcp`，固定版本 `0.6.1`、修订 `ed6e336b607424c66347b33f1df8b4eccddd0864`。
- 远端地址：`https://logbrew.co/mcp`，Streamable HTTP。旧地址 `https://mcp.logbrew.co/mcp` 仍可用，本适配器使用新地址。
- 上游文档：`https://docs.logbrew.co/guides/mcp`。

## 提供对象

本适配器只注册三个只读入口：

| 引用 | 上游工具 | 含义 |
| --- | --- | --- |
| `logbrew-26e8b792@issue=latest` | `issues_list` | 列表首页第一条问题记录 |
| `logbrew-26e8b792@log=latest` | `logs_list` | 列表首页第一条日志记录 |
| `logbrew-26e8b792@product=overview` | `analytics_overview` | 产品分析概览 |

`latest` 仅表示“上游列表首页返回的第一条”，不保证按时间排序。`product=overview` 是产品分析概览视图，不是单个商品。

## 部署

将 `gateway.yaml` 合并到 ASG 网关配置，并确保扩展 ID `logbrew-26e8b792` 已启用。三个上游工具分别绑定为独立 MCP 源，适配器通过 `ctx.mcp.call` 只读调用，不调用任何写操作。

## 凭据要求

LogBrew 使用 OAuth：

1. 在支持 OAuth 的 MCP 客户端中登录 LogBrew，并选择允许读取的项目。
2. 授权只授予 `read` 范围即可；本项目不需要 `write`，可在授权时拒绝写权限。
3. 网关使用静态 `Authorization: Bearer` 头，因此需要把有效访问令牌放入环境变量 `LOGBREW_ACCESS_TOKEN`。仓库中不包含任何实际凭据。
4. 上游访问令牌有效期约 1 小时，并依赖客户端刷新。静态网关不会自动完成 OAuth 刷新，令牌过期后需要更新该环境变量；未登录、令牌失效或未授权项目会返回 `OBJECT_AUTH_REQUIRED`。

## 未实测与能力边界

- 本次交付未连接真实 LogBrew 服务实测，因为材料中没有可用凭据。
- 节选未包含完整操作参考和输入/输出 Schema，因此适配器不猜测过滤参数、ID 参数或分页字段，只以空参数调用已明确列出的只读工具。
- 如果上游要求必须提供项目、时间范围等参数，空参数调用会失败，此时应依据完整操作 Schema 再扩展适配器。
- 未提供任意问题 ID、日志 ID 或项目 ID 的定位能力，也未实现游标翻页、全文搜索或关联链接。
- 结果同时兼容 `structuredContent` 与文本中的 JSON；问题、日志列表会从常见数组字段中取首条，输出结构以真实上游响应为准。
- 上游只读工具名称来自其文档；工具错误不会被当作对象数据返回。网关超时设置为 30 秒。
