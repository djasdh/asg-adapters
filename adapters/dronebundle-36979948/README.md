# DroneBundle 单源适配器

## 上游

- 服务：DroneBundle，商业无人机运营工作区。
- MCP 名称：`com.dronebundle/mcp`。
- 仓库：`DroneBundle/dronebundle-mcp`，材料给出的 revision 为 `0fedadcd973aa386da869e0823f3df36a028fc89`。
- 远程 MCP 地址：`https://api.dronebundle.com/v1/mcp`。
- 传输：Streamable HTTP，使用 DroneBundle 账号的 OAuth 登录。
- 本适配器只读，只绑定 `get_project`、`get_flight`、`get_project_discussion` 三个读取工具，不调用创建、更新、删除或审批操作。

## 对象与地址

- `project`：项目，地址 `dronebundle-36979948@project=<projectId>`，调用 `get_project`。
- `flight`：飞行记录，地址 `dronebundle-36979948@flight=<flightId>`，调用 `get_flight`。当上游返回 `projectId`、`project_id` 或嵌套的 `project.id` 等关联项目标识时，附加 `project` 链接。
- `chat`：项目讨论，地址 `dronebundle-36979948@chat=<projectId>`，调用 `get_project_discussion`，并始终附带回指所属项目的 `project` 链接。讨论不是按单条消息独立寻址，消息内嵌在该对象的 `data.messages` 或上游原始对象中。

所有 ID 均为数字时转换为数字传给上游，其他合法标识按字符串传递。对象数据保留上游原始结构，不对未声明字段做改写。

## 部署

将 `gateway.yaml` 合并到网关配置。三个上游工具分别绑定为三个 MCP 源，全部通过 `adapter_only` 暴露给 `dronebundle-36979948` 扩展。上游地址已固定为官方远程 MCP，不需要安装 npm 包。远程服务器使用 OAuth，网关需要支持或由运行环境完成上游 OAuth 授权；配置文件不包含任何实际凭据。若当前网关版本不能完成该远程 OAuth，读取会失败并返回鉴权错误，需要先升级网关或补充其 OAuth 支持，而不是写入明文令牌。

## 凭据要求

所有三个对象都读取账号可见的工作区数据，没有发现无需凭据即可读取的公开数据工具。用户必须拥有 DroneBundle 账号，并在上游完成 OAuth 登录和授权。适配器只能看到该账号有权查看的项目、飞行和项目讨论。未登录、授权失效或权限不足时，上游错误会映射为 `OBJECT_AUTH_REQUIRED`；找不到对象时尝试映射为 `OBJECT_NOT_FOUND`，其他失败返回 `OBJECT_UPSTREAM_ERROR`。

## 搜索与其他能力

未声明 `search` 能力，也未提供独立搜索入口。材料只给出了工具名和用途，没有提供上游 `search` 工具的输入字段、输出数组路径和分页契约，因此没有据此猜测查询参数或结果结构。分页集合对象也未声明，因为现有证据不足以确认列表工具的分页字段和行记录地址格式。

## 未实测情况

- 本适配器未使用真实 DroneBundle 账号执行，也没有可用的 OAuth 授权、测试项目、飞行或讨论数据。
- 材料提供了 OAuth 方式和只读工具名称，但没有提供每个工具的完整输入 Schema 与成功响应示例。实现采用常见参数约定：`get_project`、`get_flight` 使用 `{ id }`，`get_project_discussion` 使用 `{ projectId }`；这些参数名和响应包装结构需要在真实账号下核对。
- `chat` 的归属按“项目讨论”理解；如果实际工具需要其他参数或讨论返回结构与预期不同，应依据真实 Schema 调整，而不能把失败响应当作对象数据。
- 示例地址中的 ID `1` 只用于展示地址格式，不代表已确认存在的真实记录。
- 适配器透传上游对象字段，因此项目、飞行和项目讨论的具体字段以账号实际返回为准；关联项目链接仅在能识别关联项目标识时生成。
