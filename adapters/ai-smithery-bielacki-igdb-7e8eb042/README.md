# IGDB 游戏适配器

- 适配器 ID：`ai-smithery-bielacki-igdb-7e8eb042`
- 上游 MCP：`ai.smithery/bielacki-igdb-mcp-server`，仓库为 `bielacki/igdb-mcp-server`，registry revision 为 `cc2ec3ed1b4ef408c8dda1cb95634ca70eedd9f2`。
- 上游远端地址：`https://server.smithery.ai/@bielacki/igdb-mcp-server/mcp`，传输类型为 Streamable HTTP。
- 版本说明：registry 标注版本为 `1.14.0`，上游仓库 `pyproject.toml` 标注为 `2.0.0`，材料未说明两者对应关系。

## 提供的能力

- 对象 `game`：地址格式为 `ai-smithery-bielacki-igdb-7e8eb042@game=<id>`，示例为 `ai-smithery-bielacki-igdb-7e8eb042@game=1942`。读取时直接调用上游 `get_game_details`，不依赖先前的搜索或会话。
- 搜索：引擎 ID 为 `gateway.search:ai-smithery-bielacki-igdb-7e8eb042`，调用上游 `search_games`，返回可直接解析的 `game` 引用。
- 仅绑定 `search_games` 和 `get_game_details` 两个原生工具；未绑定写操作，也未暴露 `custom_query`、`get_most_anticipated_games` 等未纳入对象模型的能力。

## 部署

将 `gateway.yaml` 中两个 MCP 源加入网关配置，并确认 `extensions` 下的 `mcp_sources` 与源键名一致。两个源都指向任务给出的远端地址，不依赖本地仓库检出或 `uvx` 启动。

## 凭据要求与运行条件

- `SMITHERY_API_KEY`：`gateway.yaml` 通过 `Authorization: env:SMITHERY_API_KEY` 引用环境变量。请把该变量设为完整的 Authorization 头值，通常为 `Bearer <Smithery API Key>`。
- 上游 README 还说明服务本身需要 `IGDB_CLIENT_ID` 和 `IGDB_CLIENT_SECRET`。本适配器不直接传递这两个变量，无法确认给定远端部署是否已配置它们；如果未配置，工具调用会失败，并可能表现为认证错误或普通 API 错误。
- 本文不包含任何实际凭据。

## 未实测情况

当前没有可用的 Smithery 或 IGDB 凭据，因此未对远端地址进行真实调用验证。工具名、参数和示例游戏 ID `1942` 均来自给定材料；响应解析兼容 MCP 的 `structuredContent` 以及内容块中的 JSON 文本，能够处理直接数组和常见的 `result`、`games`、`results`、`data`、`items` 包装。若远端只返回格式化后的非 JSON 文本，读取会报 `OBJECT_INVALID_RESPONSE`，不会构造或伪造游戏数据。
