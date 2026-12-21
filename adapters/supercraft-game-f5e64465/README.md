# supercraft-game-f5e64465

Supercraft 游戏服务器 ASG 单源适配器，上游为 Supercraft Game Servers。

## 上游与地址

- 上游仓库：https://github.com/numlu/mcp-server
- 上游产品页：https://supercraft.host/ai/
- MCP 地址：`https://claws.supercraft.host/mcp`
- 传输方式：Streamable HTTP，MCP 请求通过 HTTP POST 发送；直接用浏览器打开该地址可能返回 HTTP 405。
- 证据版本：registry revision `7033c1ebe0303d5a1ab262abe64566d8771f8a7f`，上游 server 版本 `1.0.1`。

## 已实现能力

- `supercraft-game-f5e64465@game=<游戏标识>`：调用免登录的 `list_games`，从返回列表中按标识定位游戏。标识优先取条目的 `id`、`slug`、`key`、`game`、`gameId` 或 `game_id`，没有时由名称归一化得到。返回 `id`、`name`，上游有简介时附带 `description`，并保留原始条目于 `source`。
- 示例引用：`supercraft-game-f5e64465@game=palworld`、`supercraft-game-f5e64465@game=project-zomboid`。
- 搜索：`gateway.search:supercraft-game-f5e64465` 基于同一次 `list_games` 的真实结果做名称、标识和简介的关键词过滤，返回可解析的 `game` 引用。它不是上游全文搜索，结果受 `list_games` 返回内容限制。
- 每次解析和搜索都重新调用 `list_games`，不依赖历史搜索、工具列表、会话或对话。

## 未实现部分

- `get_game`、`list_regions` 仅在材料中被提及，未提供入参 Schema，因此未调用。
- 私有服务器状态、游戏日志及 `log` 对象需要用户先在 Supercraft 完成浏览器登录授权；材料未给出对应工具名和参数，未做猜测，也未实现。
- `project` 对象没有可查证的独立接口，未实现；Project Zomboid 作为游戏条目由 `game` 覆盖。
- 适配器只读，仅调用 `list_games`，不调用购买、重启、开关服或其他写操作。

## 部署

将本目录文件交给 ASG 网关加载，并使用随附的 `gateway.yaml` 片段。网关需要能访问 `https://claws.supercraft.host/mcp`。该上游是远端 MCP 服务，不需要本地 npm 包或启动命令；来源绑定为 `supercraft_game_list_games`，工具为 `list_games`，超时 30 秒。

## 凭据要求

`list_games` 按上游说明无需登录，因此 `gateway.yaml` 未配置认证头。文件中不包含任何实际凭据。若以后接入需要登录的日志或服务器工具，应由部署环境通过 `env:变量名` 注入授权信息，不能写入仓库。

## 未实测说明

本适配器未在真实网关上对上游地址做在线实测。`list_games` 无参、免登录以及基本用途来自上游 README；其精确响应结构、字段名和游戏标识未在材料中给出。实现兼容数组、`{games:...}`、`{items:...}`、`{results:...}`、`{data:...}` 以及 JSON 文本响应，并对常见标识字段做归一化。若上游实际返回非 JSON 文本、不同字段名或不同标识格式，可能以 `UPSTREAM_ERROR` 或 `OBJECT_NOT_FOUND` 失败。上线前应对该 URL 实测上述两个示例引用和搜索。
