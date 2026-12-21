# Mappex — Game Design & Steam Research 适配器说明

## 上游与地址

- 上游登记项：`ai.mappex/game-design-steam`
- 仓库：`MappexAI/mcp`（登记版本 `1.0.0`，revision `2c3c6d3ee6846d5ba3868ec30f10a175576a4b9b`）
- 服务地址：`https://mappex.ai/api/mcp`
- 传输方式：远端 Streamable HTTP
- 官网与接入说明：`https://mappex.ai/features/mcp`、`https://mappex.ai/integrations/mcp`

## 当前能力范围

本适配器有意不声明 `game` 或 `document` 业务对象，也不提供搜索能力。

材料只说明上游面向 Steam 已发售游戏的设计证据、评论分析、机制基准、发行商与文档研究，并给出一个公开页面示例 `https://mappex.ai/game/1809540/overview`。但材料没有给出读取这些数据所需的上游 MCP 工具名、输入参数、分页方式、错误格式或响应 Schema。按“不猜测上游接口、不伪造 ID、不用空壳对象冒充数据”的要求，无法安全实现可冷启动的 `game` / `document` 解析，也不能保证某次调用会返回可验证的 `game` 或 `document` 记录。

仓库说明中唯一明确点名的 MCP 工具是 `get_mcp_status`。它只用于连通性与状态检查，不是业务对象，因此网关仅绑定该工具，不把它暴露为 `game`、`document` 或搜索数据。`index.mjs` 对任何地址都返回 `OBJECT_INVALID_REF`，因为 manifest 没有声明对象；这不会伪造记录或吞掉上游错误。

## 部署

`gateway.yaml` 将已验证的工具名 `get_mcp_status` 绑定到唯一的远端传输实例，并通过环境变量注入鉴权头。部署时需要提供：

- `MAPPEX_API_KEY`：值为完整的 `Bearer <Mappex API Key>`，包括 `Bearer ` 前缀，因为上游登记的材料要求 `Authorization: Bearer YOUR_API_KEY`。不要把真实密钥写入仓库或配置文件。

上游说明提到新验证账号有 40 个免费试用额度，之后按调用计费；这不等于“无凭据可读”。当前没有证据表明存在无需凭据即可读取的业务工具。

## 凭据与只读边界

- 需要 Mappex API Key，来源为 `https://mappex.ai/integrations/mcp`。
- 仅绑定状态查询工具，不调用写操作。
- 不绑定或执行任何未经材料确认的 `game`、`document` 或其他业务工具。

## 未实测情况

以下内容均未通过真实网络调用验证：

- `https://mappex.ai/api/mcp` 在当前环境下是否可达。
- `get_mcp_status` 除名称外的参数、响应结构及错误行为；材料仅将其作为免费状态检查工具提及。
- 环境变量 `MAPPEX_API_KEY` 的取值方式是否会被网关原样展开为 `Authorization` 头。
- `game`、`document` 及搜索所对应的上游工具、Schema、Steam App ID 参数、分页和返回结构。
- 公开页面示例是否能通过 MCP 读取，以及是否需要额外鉴权。

补齐上游 `tools/list`、相关工具输入 Schema、响应示例与错误码后，才能把真实工具绑定进 `gateway.yaml`，并在 manifest 中增加有意义的 `game`、`document` 对象及解析实现。
