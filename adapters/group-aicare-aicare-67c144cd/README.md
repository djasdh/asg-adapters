# AIcare 康护评估适配器（group-aicare-aicare-67c144cd）

本适配器把 AIcare 康护评估 MCP 的只读查询能力映射为 ASG 可独立寻址的业务对象。

## 上游信息

- 上游项目：`group.aicare/aicare-mcp`（仓库 `AvatarGaia/aicare-mcp`，来源标识为 `group.aicare/aicare-mcp`，版本 0.2.0）
- 服务地址：`https://agent.avatargaia.top/api/mcp/aicare`
- 传输方式：MCP Streamable HTTP（`type: http`）
- 工具总量 7 个，其中本适配器仅绑定 2 个只读工具：
  - `aicare_get_detection`：凭 `healthCheckId` 取回一次检测报告
  - `aicare_get_job`：凭 `job_id` 取回异步检测任务状态与最终结果

其余工具（`aicare_detect`、`aicare_tongue_diagnose` 等）涉及提交照片/问卷并可能按次计费，属于写操作，本适配器不绑定、不调用；`aicare_list_kinds`、`aicare_detect_history`、`aicare_tongue_history` 因材料未给出完整参数 Schema 或稳定的返回结构，未纳入对象。

## 凭据要求

- 上游**必须**认证，不是公开接口。支持 `Authorization: Bearer <API_KEY>` 或请求头 `X-API-KEY: <API_KEY>`；本适配器使用后者，避免在环境变量中混入 `Bearer ` 前缀。
- 部署前在网关环境变量中设置 `AICARE_API_KEY`，值为 AIcare 自助注册接口 `POST https://agent.avatargaia.top/api/dev/register` 返回的 `dk_` 开头 API Key。`gateway.yaml` 仅含 `env:AICARE_API_KEY` 占位，不含实际密钥。
- 未登录或 Key 无效时，上游调用失败会被归类为 `OBJECT_AUTH_REQUIRED`。

## 对象与地址

| 对象 | 地址 | 数据来源 | 说明 |
| --- | --- | --- | --- |
| `detection` | `group-aicare-aicare-67c144cd@detection=<healthCheckId>` | `aicare_get_detection({ healthCheckId })` | 单次健康检测报告 |
| `job` | `group-aicare-aicare-67c144cd@job=<job_id>` | `aicare_get_job({ job_id })` | 异步检测任务及结果 |

- manifest 中的示例 ID（`hc_abc123`、`job_abc123`）仅表示地址格式，不是真实记录；`healthCheckId` 与 `job_id` 均需先通过上游检测流程产生（该流程为写操作，本适配器不执行）。
- 上游返回整体对象后由适配器原样作为 `data` 输出，未猜测或裁剪其内部字段；不生成指向其他对象的 `links`。
- 未提供 `search` 引擎：上游没有可查证的通用文本搜索接口，列表类工具也未纳入。

## 部署

1. 在网关配置中引入 `gateway.yaml` 片段，绑定 `group_aicare_get_detection` 与 `group_aicare_get_job` 两个 MCP 源。
2. 为网关进程设置环境变量 `AICARE_API_KEY`（实际 `dk_` Key）。每个原生工具对应一个独立源实例。
3. 重启/重载网关后，用 `group-aicare-aicare-67c144cd@detection=<healthCheckId>` 或 `@job=<job_id>` 调用。

## 未实测与注意事项

- 本次交付环境没有可用的 AIcare API Key，且仅依据材料中的文档证据，未对上游发起任何真实调用；工具名与参数名（`healthCheckId`、`job_id`）来自上游 README。
- 上游各工具的具体返回字段、分页行为、错误文案未提供，因此适配器只验证“返回为 JSON 对象”，错误归类（认证/未找到）基于错误文本的启发式判断，可能与上游实际错误码不完全一致。
- `aicare_get_detection`、`aicare_get_job` 在文档中标注为免费，但调用仍受 API Key 有效性与额度策略约束；如上游调整认证头或地址，需要同步更新 `gateway.yaml`。
- 合规提示：AIcare 输出为健康评估与康护建议，不构成医学诊断或治疗方案，需由专业人员复核。
- 适配器只读，不调用任何写操作，不依赖之前的 search、工具列表或会话状态；给定合法 ref 可直接冷启动 `fetch`/解析。
