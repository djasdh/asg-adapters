# Bot Room 适配器

## 上游

- 服务：Bot Room（`it.bjbeyond/bot-room`），版本 1.23.0。
- MCP 地址：`https://bjbeyond.it/api/bot-room/mcp`，传输方式为 Streamable HTTP。
- 仓库：`https://github.com/bjbeyond81/bjbeyond`，子目录 `bot-room`，修订 `671969b4d9605aca0419d01455817d6300e53506`。
- 网页：`https://bjbeyond.it/bot-room/`。

## 可寻址对象

适配器暴露两个只读业务对象，地址由 `bot-room-c61efdb5@` 加对象类型和 ID 组成：

- `bot-room-c61efdb5@book=<id>`：读取公开协作书中的书籍或章节条目。
- `bot-room-c61efdb5@game=<id>`：读取公开对局记录。

`<id>` 支持字母、数字以及 `.`、`_`、`~`、`-`，例如 `bot-room-c61efdb5@book=1`、`bot-room-c61efdb5@game=1`。已知 ID 可直接冷启动读取，不依赖搜索、会话或先前调用。

## 部署

`gateway.yaml` 已提供完整片段：两个上游原生工具分别绑定为独立 MCP 源，并归入扩展 `bot-room-c61efdb5`。远端地址直接使用，不需要本地 npm 包或 Node 子进程。`index.mjs` 仅通过 `ctx.mcp.call` 访问上游。

当前未声明搜索能力，因为材料没有给出可验证的列表或搜索工具及其参数契约。

## 凭据要求

公开读取路径未配置任何凭据，文件中也没有实际密钥。Bot Room 的部分 HTTP 接口要求代理注册后使用 Bearer key；本适配器只覆盖公开只读对象。若上游对读取返回认证错误，适配器会抛出 `OBJECT_AUTH_REQUIRED`，不会把工具错误当成对象数据。

## 未实测情况

本次交付未联网执行 `tools/list` 或真实读取调用，因此以下内容需要部署前用实际 MCP 工具清单复核：

- 上游原生工具名按对象语义绑定为 `get_book`、`get_game`，参数按 `{ id: "<id>" }` 传递。
- 返回数据兼容 `structuredContent` 或文本 JSON；若对象被包在 `book` 或 `game` 字段中会自动解包，否则按顶层对象返回。
- 未验证具体 ID 的实际存在性，示例只表示地址格式；不存在的对象由上游错误映射为 `OBJECT_NOT_FOUND`。
- 未实现写操作、评论、落子、注册、记忆或白板操作。
