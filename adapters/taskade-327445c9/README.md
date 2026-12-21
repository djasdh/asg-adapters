# Taskade 项目与任务适配器

## 上游与地址

- 上游：Taskade MCP，注册名 `io.github.taskade/mcp-server`。
- 仓库：https://github.com/taskade/mcp 。
- 托管地址：https://www.taskade.com/mcp 。
- 本适配器使用 npm 包 `@taskade/mcp-server@1.0.4` 的本地 stdio 入口，由网关通过 `npx` 启动；该入口转发到 Taskade 托管服务。
- 适配器 ID：`taskade-327445c9`。

## 对象与地址

声明两个只读业务对象：

- `project`：`taskade-327445c9@project=<projectId>`。
- `task`：`taskade-327445c9@task=<projectId>/<taskId>`。

`projectId` 与 `taskId` 来自 Taskade；如果 ID 含有特殊字符，放入地址前应按 URL 组件编码。任务地址必须同时提供所属项目 ID，因为实现通过读取项目数据定位任务，不假设存在单独的任务读取工具。

`asg-extension.json` 中的 `PROJECT_ID`、`TASK_ID` 是格式占位符，不是真实 ID，也不是已经验证存在的对象。没有凭据和真实项目 ID 时无法给出可成功读取的 Taskade 对象示例。

任务的 `links.project` 指向其所属项目；项目对象不附加额外链接。

## 凭据与部署

需要环境变量 `TASKADE_API_KEY`，值为 Taskade 个人 API Token，可在 Taskade 的 Settings > API 获取。网关配置只使用 `env:TASKADE_API_KEY` 占位，不包含实际密钥。没有该凭据时读取会失败，适配器会尽量将上游认证错误映射为 `OBJECT_AUTH_REQUIRED`。

托管地址采用 OAuth 登录，不适合在静态 `gateway.yaml` 中完成交互式授权；因此配置使用支持 `TASKADE_API_KEY` 的本地 stdio 包。部署前需在网关运行环境中设置 `TASKADE_API_KEY`，并确保可执行 `npx` 且能访问 npm 与 Taskade。

## 调用链、分页与限制

- 项目：调用绑定的 `taskade_read_project_327445c9`（上游工具 `read_project`，参数 `projectId`），读取并解包项目数据。
- 任务：先读取所属项目，再在项目返回数据中递归查找匹配的任务 ID，支持任务位于嵌套的 `tasks`、`subtasks`、`children` 等结构中的常见情况。
- 没有实现分页，也没有实现搜索。

## 未实测事项

本适配器未联网实测，也没有使用真实 Taskade 账号、API Key、项目 ID 或任务 ID 验证。材料摘录只给出了 `read_project` 工具名以及 `search` 等工具名，没有提供完整工具入参/返回 Schema，也没有给出可公开读取的 Taskade 数据。实现按 Taskade 常见的 `projectId` 参数名调用 `read_project`，兼容 MCP `structuredContent` 与 JSON 文本返回；如果上游实际字段、参数名或返回格式不同，读取可能失败，需要按实际 Schema 调整。

未声明 `package` 对象，因为摘录没有提供读取 npm 包或 Taskade App Kit 包的只读工具接口；未声明 `provides: ["search"]`，因为摘录只有 `search` 工具名，缺少查询参数与结果结构，无法在不猜测接口的情况下实现可靠搜索。
