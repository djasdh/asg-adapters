# Dreamboard Studio 公开模板适配器

- 适配器 ID：`dreamboard-studio-board-game-card-ga-42802684`
- 上游仓库：`dreamboard-games/board-game-design-mcp`（revision `9d3989972eb46a46c4e78357403db631dd6ce1f4`，包版本 `1.0.1`）
- 上游地址：`https://api.dreamboard.games/mcp`
- 协议：Streamable HTTP

## 已实现能力

- `template`：通过模板 ID 读取单个公开模板。已知示例：`dreamboard-studio-board-game-card-ga-42802684@template=kitbitz-creatures`。
- `collection`：`dreamboard-studio-board-game-card-ga-42802684@collection=templates`，列出公开模板目录，每行给出可解析的模板引用。
- 搜索：`gateway.search:dreamboard-studio-board-game-card-ga-42802684`。调用 `list_templates` 拉取公开模板目录后在适配器内按关键词过滤和排序，返回模板引用与单行标题摘要。

上游调用链：

- 模板读取：`read_template({ template_id })`
- 模板目录与搜索：`list_templates({})`
- 引用解析、ID 校验、响应解包和关键词过滤均在 `index.mjs` 内完成。

## 部署

`gateway.yaml` 为每个原生工具绑定一个独立实例，并将它们放入 `dreamboard-studio-board-game-card-ga-42802684.mcp_sources`。传输使用上游远端地址，不包含任何密钥。

## 凭据要求

上游文档说明该服务使用 OAuth 2.0 PKCE，无需 API key；公开模板目录和模板读取被描述为可浏览起始模板、无需接触用户项目。网关片段未配置 OAuth，若上游对某个读取请求实际要求授权，适配器会返回 `OBJECT_AUTH_REQUIRED` 或在搜索中返回认证类错误。需要登录才能访问的工程、编辑、导出 PDF 与规则试玩能力不在本适配器范围内。

## 未实测与未覆盖说明

- 未对远端服务进行在线实测；响应结构依据文档中出现的工具名与参数示例实现，并对 `structuredContent`、文本 JSON、常见数组包裹字段做了容错解析。
- 目录分页未在上游证据中说明，因此集合对象不生成 `next`/`prev` 链接。
- 上游证据未给出项目、游戏、PDF 导出、规则试玩等对象的具体读取工具与参数，故未声明或伪造 `game`、`pdf` 等对象；`read_guide` 仅出现在 stdio bridge 说明中，未确认远端可用，也未实现。
- 只使用只读工具 `list_templates` 与 `read_template`，未调用任何写操作。
