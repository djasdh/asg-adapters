# AIm 训练日志适配器

## 上游与地址

- 上游：AIm Workout Journal（`com.aim-journal/aim`，仓库 `persistmcp/aim`，版本 1.4.0）。
- 地址：`https://aim-journal.com/mcp`，为远端 Streamable HTTP MCP，不需要本地安装包。
- 官网公开的训练计划页面无需登录，但不属于本适配器的对象；本适配器只读取账户内的训练计划和训练日志。

## 部署与凭据

- 部署方式：在网关中配置远端 MCP 源。`gateway.yaml` 把 `get_program` 和 `get_session` 分别绑定为两个上游源，适配器通过这两个源读取数据。
- 凭据要求：上游使用 OAuth 2.1。未授权请求会收到 401，并需要用户在浏览器完成授权；因此不能只靠静态请求头工作。网关必须支持上游 OAuth 流程，或由部署环境提供已授权的 MCP 会话。
- 本文和配置中不包含任何实际凭据。

## 对象

- `workout=current`：读取当前训练计划，对应上游 `get_program`，返回 `workout` 类型。
- `log=<session_id>`：读取单次训练日志，对应上游 `get_session`，返回 `log` 类型。`session_id` 使用不透明标识符，格式示例仅说明可接受的字符形式，不代表真实存在的日志。

## 限制与未实测说明

- 未进行真实账户的联调或实测。上游材料只给出了工具名称和用途，没有给出完整的输入、输出 JSON Schema；返回数据按上游对象原样透传，只校验其为非空对象。
- `get_program` 按无参数调用；`get_session` 按 `session_id` 参数调用。这两项以及会话 ID 的实际格式需要在有授权的环境中核对。
- 上游错误会转换为适配器错误：未授权返回 `OBJECT_AUTH_REQUIRED`，不存在返回 `OBJECT_NOT_FOUND`，其余上游或解析失败返回 `UPSTREAM_ERROR`。
- 未实现搜索能力：材料中没有可验证的搜索工具参数和结果结构，因此没有声明 `search` 能力。
- 仅使用只读工具，不调用记录、更新、删除或导入等写操作。
