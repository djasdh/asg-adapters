# GlucoBeat 适配器

- 适配器 ID：`glucobeat-c701cd55`
- 上游：GlucoBeat MCP，托管服务 `https://mcp.glucobeat.com`，使用 Streamable HTTP。
- 上游仓库：<https://github.com/dmbejar/glucobeat-mcp>
- 上游版本证据：`1.0.1`
- 业务域：个人健康数据（血糖日记）。

## 已提供的对象

仅提供 `profile`，引用格式为：

```text
glucobeat-c701cd55@profile=me
```

读取时调用上游只读工具 `get_profile`，不调用任何写入工具。`me` 表示当前 OAuth 授权账户，不支持读取其他账户。

## 凭据要求

上游要求 GlucoBeat 账户，并通过 OAuth 2.1 授权；读取数据需要 `read` 权限范围。此部署不实现 OAuth 登录流程，而是假定网关进程已获得有效的 OAuth 访问令牌，并通过环境变量 `GLUCOBEAT_ACCESS_TOKEN` 注入 `Authorization: Bearer ...` 请求头。环境变量中不得写入示例值，实际值必须由部署方提供。

令牌过期、未授权、缺少 `read` 权限范围或套餐不允许相应读取时，上游调用会失败。上游文档说明：记录和最近 3 天免费，完整历史查询需要 Premium；`get_profile` 也会说明当前套餐允许读取的范围。

## 部署

将 `glucobeat-c701cd55` 扩展与 `glucobeat_get_profile` MCP 源加入 ASG 网关配置，并在启动网关前设置 `GLUCOBEAT_ACCESS_TOKEN`。适配器入口为 `index.mjs`，不依赖第三方包。

## 未实测与限制

- 本次交付仅依据公开 README、注册表信息和工具列表，没有可用的 GlucoBeat 凭据，未实际调用上游，也未验证真实响应字段、错误码或令牌注入方式。
- `get_profile` 在文档中被列为读取当前账户资料的只读工具，未列出业务参数；实现以空参数对象调用，但该点未实测。
- 未提供 `chat`、`log`、`workout`、血糖读数、条目、统计等对象或搜索能力：现有材料没有给出这些读取工具的参数 Schema、条目 ID 格式、分页方式和响应结构，无法在不猜测接口的前提下实现可冷启动解析的引用。
- 不应把本适配器用于医疗诊断或剂量决策；上游文档明确 GlucoBeat 不是医疗器械。
