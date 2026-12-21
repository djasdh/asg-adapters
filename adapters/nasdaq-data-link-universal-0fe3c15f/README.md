# Nasdaq Data Link 只读适配器（Universal MCP）

## 上游与身份

- 上游平台：Universal MCP，运营方 Lancaster Agentic LLC。
- 上游连接器：Nasdaq Data Link (Universal MCP)。
- 适配器身份：`nasdaq-data-link-universal-0fe3c15f`。
- 平台身份与适配器身份分开：适配器 id 使用任务给定的 `adapterId`，不将 Universal MCP 注册为适配器 id。

## 地址与对象

- 上游远程 MCP 地址：`https://api.universalmcp.app/mcp/nasdaq-data-link-time-series-and-table-data`
- 传输方式：Streamable HTTP。
- 对外只读对象：`table`。
- 引用格式：`nasdaq-data-link-universal-0fe3c15f@table=<table_code>`
- 示例：`nasdaq-data-link-universal-0fe3c15f@table=WIKI`
- 适配器只暴露 `table`，不暴露与 Nasdaq 表数据无直接关系的其他候选类型，也不提供写操作。

## 调用链

1. 解析 `table=<table_code>`。
2. 通过网关源 `nasdaq_table` 调用上游原生工具 `table`，传入 `{ id: <table_code> }`。
3. 读取 MCP 响应中的 `structuredContent`，若不存在则解析文本内容中的 JSON。
4. 校验结果非空且不是错误载荷，再以 `{ type: "table", data }` 返回。
5. 上游认证错误映射为 `OBJECT_AUTH_REQUIRED`，未找到映射为 `OBJECT_NOT_FOUND`，其他读取失败映射为 `OBJECT_UPSTREAM_ERROR`。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 网关配置目录。
2. 网关按 `gateway.yaml` 加载远程 MCP 源 `nasdaq_table`。
3. 设置环境变量 `UNIVERSALMCP_AUTHORIZATION`，值为预取得的完整认证头，例如 `Bearer <token>`；不要把实际凭据写入仓库或 README。
4. 重启网关后，使用 `nasdaq-data-link-universal-0fe3c15f@table=WIKI` 做只读调用验证。

## 凭据要求

- 上游文档说明使用 OAuth 2.0/2.1 动态发现，并按用户和区域控制权限。
- 本网关配置不包含交互式 OAuth 流程，需要由部署方预先取得访问令牌并放入 `UNIVERSALMCP_AUTHORIZATION`。
- 未发现可确认的公开免凭据读取方式；若目标部署允许匿名访问，可移除该认证头，但需自行验证。
- 适配器只调用读取工具，不调用任何写操作或管理操作。

## 未实测说明

本适配器未在真实凭据下实测。原因是没有可用的 Universal MCP 凭据，且材料未提供上游工具的完整输入输出 Schema。因此以下内容尚未得到线上验证：

- 上游工具名 `table` 是否与目标端点当前暴露的名称一致；
- 上游工具是否确实以 `id` 接收表代码；
- `WIKI` 在目标端点上的当前可读性及权限要求；
- 上游返回的 JSON 包装形态是否始终可由当前解析逻辑识别。

若上游工具名不同，只需调整 `gateway.yaml` 中 `nasdaq_table.tool`；若入参字段不同，需同步调整 `index.mjs` 中的 `{ id: match[1] }`。本适配器不提供公开搜索能力，也不声称能够绕过上游认证或权限限制。
