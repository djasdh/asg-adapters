# howtoplay.ro 罗马尼亚桌游比价适配器

## 上游

- 上游 MCP：`howtoplay.ro: Romanian board game prices`
- 注册标识：`ro.howtoplay/howtoplay-mcp`，版本 `1.0.0`
- 远端地址：`https://mcp.howtoplay.ro/mcp`（Streamable HTTP）
- 源码仓库：`https://github.com/liviubarbacaru/howtoplay`，MCP 位于 `mcp` 子目录

## 提供的对象与能力

- `game`：一款桌游的详情。地址示例：`howtoplay-ro-romanian-board-game-pri-4ae92309@game=13`。读取时调用上游 `get_game`，并返回指向 `price` 的关联链接。
- `price`：某款桌游的当前价格、门店报价或历史价格聚合。地址示例：`howtoplay-ro-romanian-board-game-pri-4ae92309@price=13`。读取时调用上游 `get_game`，从响应中提取价格相关字段，并返回指向 `game` 的关联链接。
- 搜索：通过网关搜索入口 `gateway.search:howtoplay-ro-romanian-board-game-pri-4ae92309`，调用上游 `search_games`，返回 `game` 引用。搜索一次最多请求 20 条结果，实际数量由上游决定。

示例中的 `13` 是 Catan 的 BoardGameGeek 数字 ID，仅用于展示地址格式；实际可用 ID 以上游搜索返回的 `id`、`slug` 等标识为准。若上游返回字符串标识，引用中的标识会进行 URL 编码，解析时会自动解码。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入扩展目录。
2. 将 `gateway.yaml` 中的 `search.sources` 合并进网关配置，并在 `extensions` 下保留本适配器的 `mcp_sources` 列表。
3. `howtoplay_search_games` 绑定上游工具 `search_games`，`howtoplay_get_game` 绑定上游工具 `get_game`；两者均为只读工具，且标记为 `adapter_only`，不会直接暴露为网关通用搜索源。
4. 远端 MCP 不需要本地命令或 npm 包。

## 凭据要求

注册信息未声明认证要求，因此示例配置未添加请求头，按公开只读服务接入；适配器内没有写入任何密钥。如果实际部署时上游要求认证，应在网关配置中通过环境变量增加请求头，例如 `Authorization: env:HOWTOPLAY_AUTHORIZATION`，并另行配置对应环境变量；不要把真实令牌写入仓库。

## 未实测情况与限制

- 本次未连接线上端点，也未执行真实工具调用。
- 材料仅包含注册表元数据，未附带上游完整的 `tools/list` 和输入、输出 Schema。当前实现按 `search_games`、`get_game` 及其常见参数约定接入：搜索使用 `query` 与 `limit`，详情使用 `id`。
- 上线前应使用 `tools/list` 核对工具名称、参数名与返回结构，并分别以公开地址实测一次 `game=13`、`price=13` 和搜索 `Catan`。
- `price` 对象完全依赖 `get_game` 响应中的价格字段；如果上游把价格拆到独立工具，或游戏确实没有报价，读取会返回 `OBJECT_NOT_FOUND`。
- 401、403 或含认证提示的上游错误映射为 `OBJECT_AUTH_REQUIRED`；其他上游错误映射为 `OBJECT_UPSTREAM`。
