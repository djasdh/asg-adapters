# Paw Pulse 监控状态适配器

- 适配器 ID：`paw-pulse-81996d52`
- 上游服务：Paw Pulse（开源项目 `dougal-paw/pawpulse`）
- 上游仓库：https://github.com/dougal-paw/pawpulse
- 上游 MCP 地址：https://pulse.dougalpaw.com/mcp
- 上游传输方式：Streamable HTTP
- 上游服务说明页：https://pulse.dougalpaw.com

## 用途与对象

Paw Pulse 为 Ollama、llama.cpp、vLLM 等自托管 LLM 服务提供心跳和性能监控，并可配置掉线、变慢、恢复等告警。本适配器只封装只读工具 `get_status`，对应一个可独立寻址的业务对象：

- 对象类型：`monitor`
- 引用格式：`paw-pulse-81996d52@monitor=<id>`
- 示例格式：`paw-pulse-81996d52@monitor=a1b2c3d4e5f6`

示例中的 ID 只用于展示格式，不是真实监控 ID；实际使用时请替换为 Paw Pulse 中的公开监控 ID。

`resolve` 收到 `monitor=<id>` 后会调用上游 MCP 工具 `get_status`，并把上游返回的状态对象作为 `data` 返回。上游返回不属于对象类型或调用失败时，会抛出错误；错误内容含 `not found`、`404` 等时映射为 `OBJECT_NOT_FOUND`，含鉴权失败信息时映射为 `OBJECT_AUTH_REQUIRED`，地址格式不符时映射为 `OBJECT_INVALID_REF`。

## 凭据要求

Paw Pulse 的 MCP 端点本身可以无凭据连接。公开监控的状态读取不需要凭据，因此本适配器可以读取公开监控。

私有监控需要对应的管理凭据才能读取状态；本适配器不保存、不接收也不转发任何凭据，因此无法读取私有监控，遇到鉴权失败会返回 `OBJECT_AUTH_REQUIRED`。

上游会修改数据的工具（如创建、更新、删除监控）未纳入本适配器，适配器不会调用任何写操作。

## 部署

上游是已部署的远端 MCP 服务，不需要安装本地包或启动本地上游进程。将本目录下的 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 放入 ASG 网关的扩展配置后，由网关通过 HTTP 访问 `https://pulse.dougalpaw.com/mcp`。

`gateway.yaml` 使用唯一数据源键 `paw_pulse_get_status`，仅绑定上游只读工具 `get_status`，并归入扩展 `paw-pulse-81996d52` 的 `mcp_sources`。

## 未实测说明

本适配器未在真实网关或真实 Paw Pulse 服务上实测。所提供的上游材料给出了 MCP 工具名 `get_status`、服务地址、REST 语义和响应解析方式，但节选没有包含 `mcp.ts` 的工具入参 Schema 完整定义。当前实现按照上游 REST 资源路径中的监控标识字段，将 MCP 入参传为 `{ id }`。部署前建议通过上游 `/openapi.json` 或 MCP 工具列表核对 `get_status` 的入参字段和返回结构；如果上游实际字段名不同，需要相应调整 `index.mjs` 中 `ctx.mcp.call` 的参数对象。

本适配器不提供搜索能力，也不支持不存在的 `alert`、`model` 独立对象，因为现有材料中没有可验证的对应 MCP 读取工具或独立寻址接口。
