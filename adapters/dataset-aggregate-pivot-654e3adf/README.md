# Dataset Aggregate & Pivot 适配器说明

## 上游与地址

- 上游：`Nero-Engine/dataset-aggregate-pivot-mcp`，版本 `0.2.0`，公开仓库为 <https://github.com/Nero-Engine/dataset-aggregate-pivot-mcp>。
- 上游 MCP 地址：`https://dataset-aggregate-pivot.nerolabs.workers.dev/mcp`，传输类型为 Streamable HTTP。
- 材料中的上游工具只有 `list_capabilities` 与 `aggregate_rows`，均为只读计算接口；未发现写入工具。

## 能力边界与对象决策

本适配器不声明 `dataset`、`group` 或 `table` 对象，也不提供搜索。

原因是上游是**无状态计算服务**：

- `aggregate_rows` 每次调用都需要在参数中直接传入完整 `rows` 以及分组、聚合、透视等配置，然后返回本次汇总结果。
- 文档没有描述数据集创建、保存、查询、分组实体或透视表实体的接口，也没有稳定的数据集、分组或表标识。
- `list_capabilities` 只返回函数、日期分桶、标签和限制等说明，不返回可寻址的数据记录。
- 文档中的示例行是调用参数示例，不是上游公开托管的动态数据集。

若用自造 ID、硬编码示例行、把整批数据塞进 ref，或把一次计算结果冒充可再次读取的持久对象，都会违反“不伪造 ID、不用空壳冒充数据、已知 ref 可冷启动读取”的要求。因此 `objects` 为空，`resolve` 对任何地址返回 `OBJECT_INVALID_REF`。`index.mjs` 不调用上游，也不把上游工具错误包装成对象。

## 部署

1. 使用同目录的 `asg-extension.json` 与 `index.mjs` 注册适配器。
2. 使用 `gateway.yaml` 中的两个只读原生工具绑定；该片段只配置远端 HTTP 传输，不启动本地进程。
3. 两个绑定标记为 `adapter_only: true`，且没有对应对象解析路径；网关不会因此自动获得可用的 ASG 对象或搜索能力。

如果未来上游公开了可保存并由 ID 冷启动读取的数据集或查询结果接口，应依据新的 Schema 重新评估对象建模。

## 凭据要求

材料声明无需安装、无需 API Key、无需注册，因此配置未设置任何请求头或环境变量。若实际部署时端点新增鉴权，需要另行以 `env:变量名` 形式提供，但当前材料没有可用的凭据名称或鉴权方案。

## 未实测情况

- 未联网访问该 MCP 端点，未执行 MCP 初始化、工具发现或工具调用。
- 未验证端点当前可用性、响应 Schema、错误格式、会话要求及 30 秒超时是否足够。
- 未在真实 ASG 网关中部署或验证空对象清单的加载行为。
- 材料在限制说明处截断；除每批最多 500 行外，其余限制值未完整获知，因此实现未依赖这些值。
- 未实现搜索或对象读取，因为没有材料证明存在可由 ref 冷启动获取的业务数据。
