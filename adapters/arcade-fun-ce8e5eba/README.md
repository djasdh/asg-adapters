# Arcade.fun 适配器（arcade-fun-ce8e5eba）

## 上游与地址
- 上游 MCP：Arcade.fun，注册表标识 `io.github.theguysaccount/arcade-fun`，仓库 `theguysaccount/mcp-catalog` 的 `servers/arcade-fun` 子目录。
- 端点：`https://arcade.fun/mcp`（服务端声明为 streamable HTTP）。
- 文档中提到用 `list_elements` 浏览游戏元素；还有 `make_game`、`validate_game`、`check_build`、`create_experience`、`upload_build`、`experience_status` 等构建/发布/审核类工具。

## 部署
- 直接使用 `gateway.yaml` 中的远端 HTTP 源 `arcade_fun_list_elements`，绑定原生工具 `list_elements`，作为 `arcade_fun` 适配器的专用源，无 npm 包启动步骤。
- 插件为单文件 ESM `index.mjs`，仅通过 `ctx.mcp.call` 调用上游，无第三方依赖。

## 凭据要求
- `list_elements` 按文档属于浏览类读取操作，未提及需要登录或密钥，预期可匿名读取。
- 若上游实际要求鉴权，可在源配置的 `transport.headers` 增加 `Authorization: env:ARCADE_FUN_TOKEN`（仅占位符，实际值由环境注入）。
- 创建、上传与审核相关工具按文档依赖每个体验的 management key，本适配器未纳入。

## 对象与解析方式
- 仅声明 `element` 对象，地址为 `arcade-fun-ce8e5eba@element=<id>`。
- 每次解析冷启动调用 `list_elements`，从返回项中依次查找 `id`、`elementId`、`element_id`、`slug`、`key`、`name` 作为元素标识；不依赖之前的搜索、工具列表或会话。
- 未实现 `game`、`review` 类型：上游文档未提供可公开读取游戏或审核记录的工具与 Schema，相关审核状态依赖 management key，无法在不猜测接口的前提下适配。
- 未提供搜索能力。

## 未实测说明
- 本适配器未进行网络实测。`list_elements` 的入参（当前按无参调用）与响应结构（是否返回 `structuredContent`、列表数组字段名）按常见 MCP 形态假设；若实际字段不同，需要调整 `parsePayload` 或 `findArray`。
- 示例地址仅展示引用格式，实际可用 ID 以上游 `list_elements` 返回为准。
