# Syro 只读适配器（syro-dbb44bbe）

## 上游与地址

- 上游：Syro 官方 MCP Server，注册名 `ai.syro/syro-mcp-server`，源码仓库 `syro-ai/syro-mcp-server`，固定版本 `0.1.0`。
- 远端地址：`https://api.syro.ai/api/v1/mcp`，文档地址 `https://syro.ai/mcp`。
- 本适配器采用官方本地 stdio 包 `@syroai/syro-mcp-server@0.1.0`，由网关通过 `npx` 启动，意图把带静态 API 密钥的 stdio 会话暴露为 ASG 对象。远端 HTTP 入口使用 OAuth 2.1 授权码流程，不适合当前只提供静态环境变量的网关配置，因此未绑定远端传输。
- 适配器地址前缀：`syro-dbb44bbe@`。

## 对象与调用链

- `syro-dbb44bbe@product=<商品ID>`：调用只读工具 `get_product`，参数 `{ id }`，返回类型 `product`。
- `syro-dbb44bbe@review=<评价ID>`：调用只读工具 `get_review`，参数 `{ id }`，返回类型 `review`。
- `syro-dbb44bbe@workspace=current`：调用只读工具 `get_workspace`，无参数，返回当前 API 密钥所属工作区，类型 `workspace`。

解析逻辑兼容上游 `structuredContent`，也兼容把 JSON 放在文本内容块中的返回形式。上游错误按鉴权、未找到和一般错误区分为 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND`、`UPSTREAM_ERROR`；地址格式错误为 `OBJECT_INVALID_REF`。实现不会调用任何写操作，也没有提供编辑草稿或发布能力。

## 部署与凭据要求

- 运行环境需要 Node.js 20 或更高版本以及 `npx`。
- 必须提供环境变量 `SYRO_API_KEY`。请使用 Syro 控制台的“Settings -> API”生成密钥；建议使用只读范围。密钥绑定单个 Syro Space，不能跨工作区访问。本仓库不包含任何实际密钥。
- 未设置 `SYRO_BRANCH`，因为本适配器只读。
- 所有引用都可以直接冷启动读取；不依赖先前的搜索、工具列表或会话状态。当前未声明 `search` 能力，因为证据中没有可核验的搜索工具及其查询参数，且上游需要工作区凭据，不存在无凭据公开读取示例。

## 未实测与需核对事项

- 当前环境没有可用的 `SYRO_API_KEY`，因此所有读取链路均未对真实 Syro 工作区实测。
- 提供的材料只包含 README、包配置和转发实现，未包含上游 `tools/list` 的工具名和入参 Schema。工具名 `get_product`、`get_review`、`get_workspace` 以及入参名 `id` 是依据文档能力描述的保守映射，部署前应通过上游 `tools/list` 核对；如名称或入参不同，只需同步修改 `gateway.yaml` 的 `tool` 与 `index.mjs` 中相应调用参数。
- 示例中的商品 ID `123`、评价 ID `456` 和固定工作区标识 `current` 仅展示地址格式，不代表实际存在的业务记录。
- 对象返回数据直接采用上游内容，未额外推断评论与商品等关联关系，也未实现列表分页。
