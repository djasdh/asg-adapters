# Fabrik 单源适配器

适配器 ID：`fabrik-19657bba`。上游为 Fabrik 的远端 MCP 服务 `https://app.fbrk.cloud/api/mcp`，传输方式为 Streamable HTTP。平台身份 `fabrik-19657bba` 与上游服务 `cloud.fbrk/fabrik` 分开使用；地址命名空间只使用适配器 ID。

## 业务输入

1. `fabrik-19657bba@api=connectors`
   读取当前组织已连接的 API 连接器目录。这是无参数读取，不需要先获取内部 ID。

2. `fabrik-19657bba@workflow=<workflow_id>`
   按工作流 ID 冷启动读取一个工作流。`workflow_id` 是调用者已知的业务标识；适配器不依赖之前的搜索、工具列表、会话或对话。示例中的 `wf_demo` 只展示 ID 槽位格式，不是可用的真实工作流 ID，使用时应替换为调用者实际拥有的 ID。

不支持搜索：材料没有给出可用于列出或搜索工作流的 MCP 工具及参数结构，因此未声明 `search` 能力，也未猜测列表工具。

## 业务输出

- `api=connectors`：返回 `{type:"api", data}`。`data` 为上游 `list_connectors` 的原始结果，不假定其外层字段名，不把连接器描述改写成其他对象。
- `workflow=<workflow_id>`：返回 `{type:"workflow", data}`。`data` 为上游 `get_workflow` 的原始结果，不猜测或伪造工作流字段。

上游 MCP 结果优先取 `structuredContent`；没有时取文本内容并尝试按 JSON 解析；若不是 JSON，则以 `{text}` 原样返回。上游 `isError` 会转成异常：消息中包含未找到或 404 时使用 `OBJECT_NOT_FOUND`，包含认证、OAuth、登录、401 或 403 时使用 `OBJECT_AUTH_REQUIRED`，其余保留原始错误消息。无法识别的地址抛出 `OBJECT_INVALID_REF`。

## 上游工具与中间转换

- `list_connectors`：无参数调用，对应 `api=connectors`。只做结果解码和错误转换，不解析内部连接器 ID，也不预取连接器详情。
- `get_workflow`：把地址中的 `<workflow_id>` 直接作为 `workflow_id` 参数调用，对应 `workflow=<workflow_id>`。不先调用其他工具换取 ID，不读取图、执行记录或环境变量。

该适配器不调用任何写工具，也不实现上游的创建、编辑、测试触发、合并、回滚或归档能力。

## 部署

依赖仅为 ASG 网关和网关自身的远端 MCP 传输能力；`index.mjs` 为单文件 ESM，无 npm 依赖。`gateway.yaml` 为每个上游原生工具分别绑定一个私有 `adapter_only` 实例，并统一放入 `extensions.fabrik-19657bba.mcp_sources`。两个实例都指向真实的远端启动地址，超时设为 30 秒。

## 凭据要求

Fabrik 文档说明，首次工具调用会打开浏览器要求登录、选择组织并授权；其 MCP 支持 OAuth 客户端元数据文档和动态客户端注册。因此本适配器不配置静态 API Key，也不包含任何实际凭据。部署网关必须支持远端 MCP 的 OAuth 流程，且操作者的 Fabrik 账号需属于已连接相应 API 连接器、且对目标工作流有读取权限的组织。未登录、未授权或组织无权限时，读取会失败并返回认证类错误。连接器本身只能由组织成员在 Fabrik 应用中授权添加，适配器不会创建连接器。

## 未实测情况

当前没有 Fabrik 账号、OAuth 授权或可用的真实工作流 ID，因此没有对联调结果进行实测：没有验证 `get_workflow` 与 `list_connectors` 的实际响应字段、错误文本和空结果形态，也没有验证网关的 OAuth 回调配置。适配器因此刻意采用原始结果透传，避免假设未在材料中给出的响应 Schema。`wf_demo` 仅为格式占位，实际可用性取决于调用者提供真实工作流 ID。未实现任务/执行记录对象，因为材料虽提到 `get_execution`、`get_event` 等工具，但没有给出可据以构造地址和解析结果的完整参数与响应结构。
