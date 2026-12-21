# got-a-plan-trip-planner-d47edf45

## 上游与地址

- 上游：Got a Plan Trip Planner（`io.github.Nemphis7/got-a-plan`，仓库 `Nemphis7/pinroute-app`，版本 `0.8.2`）。
- MCP 地址：`https://gotaplan.app/mcp`，传输方式为 Streamable HTTP。
- 材料中明确的只读工具包括 `list_trips`、`country_weather` 等；本适配器只调用 `list_trips`，不调用任何写入或删除工具。
- 任务登记信息中的 `chat`、`flight`、`route` 没有对应的独立读取工具：材料未给出聊天记录接口，也未给出按航班或按路线单独取数的工具及稳定 ID。因此只把可由 `list_trips` 独立读取的行程暴露为 `trip` 对象；航班、路线、停靠点等保留在行程原始数据内，不另行生成不可解析的引用。

## 对象与地址

- `trip`：一条已保存的旅行规划。
- 地址格式：`got-a-plan-trip-planner-d47edf45@trip=<tripId>`；`<tripId>` 中不能包含空白字符。
- `resolve` 会调用 `list_trips`，按行程记录中的 `id`、`trip_id`、`tripId` 或 `uuid` 字段匹配 ID，并把匹配到的原始行程对象作为 `data` 返回。上游没有提供按 ID 直接读取行程的工具，这里的 ID 查找是对行程列表的筛选。
- 找不到对应行程时抛出 `OBJECT_NOT_FOUND`；地址格式错误时抛出 `OBJECT_INVALID_REF`。

## 部署与凭据

- `gateway.yaml` 将唯一的原生工具实例 `got_a_plan_list_trips` 绑定到 `list_trips`，供本扩展的 `resolve` 使用。
- 上游 README 说明服务端会校验来自 Got a Plan 登录服务的令牌，因此需要用户账号登录。`gateway.yaml` 使用 `Authorization: env:GOT_A_PLAN_AUTHORIZATION`，部署时须把环境变量设为完整认证头值（通常为 `Bearer <token>`）。材料未给出具体的 OAuth 流程或令牌获取方式；如实际网关采用不同的认证头方案，应根据线上情况调整这一配置。
- 不得把实际令牌写入仓库或本文档。

## 未实测与限制

- 当前没有可用账号及令牌，未对线上 MCP 执行实际调用。
- 摘录只描述了 `list_trips` 的行为，未给出其完整返回 Schema。实现会兼容顶层数组，以及位于 `trips`、`items`、`results`、`data` 键下的数组，并兼容有限的嵌套；若线上返回结构不同，需要按真实响应调整解析。
- 仅支持单行程寻址，不提供搜索、分页或独立航班/路线寻址。
