# longevity-review-296d2337

Longevity Review 的 ASG 单源适配器。只读访问公开的 Longevity Review MCP 服务，对外提供三类业务对象：循证综述 `review`、远程医疗 12 个月价格榜 `price`、美国州实验室准入档案 `profile`，以及一个聚合搜索入口。

## 业务输入与输出

### 1. `review`：循证综述对象

- 输入：地址 `longevity-review-296d2337@review=<查询词>`，查询词为 URL 编码后的干预、疗法或证据主题，例如 `review=rapamycin`、`review=metformin`。
- 上游工具：`lookup_longevity_evidence`。
- 上游参数：`{ query: <查询词> }`。
- 中间转换：解码地址中的查询词并校验长度，然后直接调用上游，不依赖之前的搜索、会话或工具列表。
- 输出：`{ type: "review", data }`，其中 `data` 保留上游返回的证据分级、试验摘要等字段；若上游返回纯文本，则规范为 `{ text: "..." }`。
- 错误：地址格式错误抛出 `OBJECT_INVALID_REF`；上游 `isError` 或传输异常抛出 `OBJECT_UPSTREAM_ERROR`；空结果抛出 `OBJECT_NOT_FOUND`。

### 2. `price`：远程医疗价格榜对象

- 输入：地址 `longevity-review-296d2337@price=<goal>[:<州代码>]`。
- `goal` 支持 `glp1`、`trt`、`nad`、`longevity`，兼容 `GLP-1`、`NAD+`、`longevity-rx` 等写法。州代码为两位大写代码，可选。
- 示例：`price=glp1`、`price=longevity:CA`。
- 上游工具：`compare_longevity_telehealth`。
- 上游参数：`{ goal, state? }`。适配器会为同一目标依次尝试上游可能采用的参数写法，例如 `glp1` 与 `GLP-1`、`longevity` 与 `longevity-rx`；这些尝试都是同一个只读业务读取。
- 中间转换：将地址中的业务目标别名归一为上游 `goal`，校验州代码；若地址带州，在返回对象的 `links.state_profile` 中提供对应 `profile` 的引用，但不预取该档案。
- 输出：`{ type: "price", data, links? }`，`data` 保留上游返回的排名、诊所、月费、12 个月费用、覆盖范围等原始结构。
- 错误：非法目标或州代码抛出 `OBJECT_INVALID_REF`；上游失败或全部目标别名尝试失败抛出 `OBJECT_UPSTREAM_ERROR`。

### 3. `profile`：州实验室准入档案对象

- 输入：地址 `longevity-review-296d2337@profile=<两位州代码>`，例如 `profile=CA`、`profile=NY`。
- 业务含义：美国某州对直接自费实验室检测的准入档案，不是个人健康档案。
- 上游工具：`check_state_lab_access`。
- 上游参数：`{ state: <两位大写州代码> }`。
- 中间转换：地址中的州代码转为大写，校验是否属于美国州代码集合。
- 输出：`{ type: "profile", data }`，保留上游返回的州级准入规则、限制或允许状态等字段。
- 错误：州代码非法抛出 `OBJECT_INVALID_REF`；上游失败抛出 `OBJECT_UPSTREAM_ERROR`；空结果抛出 `OBJECT_NOT_FOUND`。

### 4. 搜索入口

- 身份：`id = "gateway.search:longevity-review-296d2337"`，`group = "gateway.search"`，`name = "longevity-review-296d2337"`。
- 输入：自然语言查询以及 `options.recallLimit`、`options.signal`。本实现每次返回一个与查询直接对应的可解析候选，避免把上游长列表拆成不稳定行号。
- 查询解析规则：
  - 同时识别到价格/费用/远程医疗意图和目标关键词时，返回 `price` 候选；若还识别到州名或州代码，则返回带州的 `price` 候选。
  - 识别到州名或州代码，并且查询涉及实验室准入、法规、检测或仅询问该州时，返回 `profile` 候选。
  - 其余查询走 `lookup_longevity_evidence`，返回以规范化查询词寻址的 `review` 候选。
- 上游调用：`lookup_longevity_evidence`、`compare_longevity_telehealth`、`check_state_lab_access`，均通过 `ctx.mcp.call` 只读调用。
- 输出：成功时 `{ ok: true, latencyMs, results: [{ ref, text }] }`，`text` 为单行文本并包含上游返回内容的摘要；失败时 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

## 上游工具与必要转换汇总

| 业务能力 | 上游工具 | 上游参数 | 适配器职责 |
| --- | --- | --- | --- |
| `review`、证据类搜索 | `lookup_longevity_evidence` | `{ query }` | URL 解码查询词、长度校验、空结果判定 |
| `price`、价格类搜索 | `compare_longevity_telehealth` | `{ goal, state? }` | 目标别名归一、州代码校验、可选州档案链接 |
| `profile`、州准入类搜索 | `check_state_lab_access` | `{ state }` | 州代码规范化与合法性校验 |

所有工具错误、传输错误和空数据均转为显式错误，不把错误文本或空壳当作业务对象。未把上游的每个工具逐一照搬；计算器类工具和需要调用者自行构造复杂输入的批量优化工具没有声明为业务对象。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 与 `README.md` 放入同一扩展包目录。
2. 网关加载 `asg-extension.json` 作为 V2 manifest；`entry` 指向 `index.mjs`。
3. `gateway.yaml` 为三个上游原生工具分别建立私有 `adapter_only` MCP 源，并全部绑定到 `extensions.longevity-review-296d2337.mcp_sources`。源名仅用于网关注册，对调用者不可见。
4. 上游为远端 Streamable HTTP：`https://longevityfrontier.co/api/mcp`。适配器本身不需要安装 npm 依赖，也不需要本地进程。

## 凭据要求

Longevity Review 公开 MCP 服务在任务材料中声明为零凭据、只读访问。`gateway.yaml` 未配置任何 `Authorization` 头或密钥占位符。若部署环境的上游网关要求额外网络策略或出口白名单，应由部署方在网关层配置，不应写入本包。

## 未实测情况

本适配器未在本次任务中联网实测。实现依据是任务材料中的 README、数据集和工具说明：

- 已从材料确认上游地址、零凭据声明以及 `lookup_longevity_evidence`、`compare_longevity_telehealth`、`check_state_lab_access` 三个工具名称和业务用途。
- 材料没有给出这三个工具的完整 JSON Schema。适配器按公开说明使用 `query`、`goal`/`state`、`state` 作为参数名，并为 `goal` 准备了少量别名重试；如果线上服务的实际参数名、枚举值或响应包装发生变化，需要在 `index.mjs` 的 `callTool` 参数处和当前解析逻辑中更新。
- `review` 的查询词直接作为对象地址的一部分，搜索结果与冷启动读取使用同一查询词，因此不依赖上游内部 ID。若上游对同一查询返回多条记录，本版本返回该查询对应的完整综述对象，而不是自行挑选第一条记录冒充唯一对象。
- 所有对象的示例地址均可由 `resolve` 直接解析；是否实际返回数据仍取决于上游在线状态和工具参数契约。
