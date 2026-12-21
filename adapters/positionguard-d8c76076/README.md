# PositionGuard 适配器

## 上游与业务对象

- 上游：PositionGuard MCP，仓库 `positionguard/positionguard-mcp`，官方远端地址 `https://mcp.positionguardai.com/mcp`。
- 适配器 ID：`positionguard-d8c76076`。
- `group`：通过上游 `list_groups` 读取当前密钥可见的群组，地址为 `positionguard-d8c76076@group=<group_id>`。
- `location`：通过上游 `list_areas` 读取群组内的位置名称与归属，地址为 `positionguard-d8c76076@location=<area_id>`。位置对象只返回名称信息，不包含坐标、人数或成员状态；若该位置带有 `group_id`，会生成可解析的 `group` 关联链接。

`where_is_member`、`who_is_at_area`、`count_members_at_area` 未接入，因为节选没有给出这些工具完整的输入参数 Schema，适配器不猜测参数名。材料中也没有与 `reaction` 对应的上游工具或输出证据，因此未声明 `reaction` 对象。

## 部署与凭据

`gateway.yaml` 使用 npm 包 `positionguard-mcp@0.1.1` 的 stdio 模式启动，每个原生工具 `list_groups`、`list_areas` 各绑定一个独立实例。需要 Node.js 22 或更高版本，并设置环境变量：

- `POSITIONGUARD_API_KEY`：PositionGuard Assistant 类型 API 密钥，建议只授予 `presence:read`、`counts:read`、`groups:read`，不要授予 `areas:read`/Places 权限，也不要使用会绕过成员助手可见性同意的 Integration 密钥。该密钥仅以 `env:POSITIONGUARD_API_KEY` 占位，文档和配置中都不包含实际值。
- 可选上游环境变量 `POSITIONGUARD_API_BASE` 未在网关中设置，使用上游默认值；`TRANSPORT=stdio` 由网关固定设置。

`schema` 中列出的字段来自上游 README；对象可能仅包含上游实际返回的字段。

## 未实测说明

本适配器未连接真实 PositionGuard 服务或真实密钥进行测试，因此以下事项尚未验证：npm 包能否正常拉取启动、密钥权限和成员同意状态、`list_groups` 与 `list_areas` 是否接受空参数对象调用、实际 ID 格式，以及上游响应字段是否与节选完全一致。manifest 中的两个 UUID 仅用于展示地址格式，不是已存在的业务记录。若上游要求 `list_areas` 必须传入 `group_id`，则当前位置对象需要补充对应的原生工具绑定和筛选参数，当前实现会直接调用并不支持该筛选。
