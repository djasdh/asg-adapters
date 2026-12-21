# applaunchflow-46c14103 — AppLaunchFlow 单源适配器

## 身份与来源

- adapterId：`applaunchflow-46c14103`
- 平台身份：AppLaunchFlow（GitHub 仓库 `ynickw/applaunchflow-mcp`，MCP server 版本 0.23.0）
- 上游 MCP：`https://mcp.applaunchflow.com/mcp`（streamable HTTP）
- 本适配器只读，不绑定创建、更新、发布、回复、删除等写入工具。

## 业务输入与输出

所有地址都带适配器前缀，网关分发后传给 `resolve` 的地址形如 `store=<projectId>`。`projectId` 为上游项目的 UUID，可由搜索返回，也可由已知引用冷启动直接读取。

### store

- 地址：`applaunchflow-46c14103@store=<projectId>`
- 上游工具：`inspect_store`，参数 `{ projectId }`
- 输入：项目 UUID。
- 输出：`{ projectId, inspection }`，`inspection` 为 `inspect_store` 解包后的商店检查视图。
- links：`listing`、`release`、`review`、`comment`，均指向同一项目的对应业务地址。

### listing

- 地址：`applaunchflow-46c14103@listing=<projectId>`
- 上游工具：`get_store_listing`，参数 `{ projectId }`
- 输入：项目 UUID。
- 输出：`{ projectId, listing }`，`listing` 为上游返回的商店文案对象或数组。
- links：`store`。

### release

- 地址：`applaunchflow-46c14103@release=<projectId>`
- 上游工具：`inspect_store`，参数 `{ projectId }`
- 输入：项目 UUID。
- 输出：`{ projectId, ... }`，从 `inspect_store` 响应中抽取的发布相关数组，如 `versions`、`builds`、`jobs`、`releases`、`tracks` 等。
- links：`store`。

### review

- 地址：`applaunchflow-46c14103@review=<projectId>`
- 上游工具：`inspect_store`，参数 `{ projectId }`
- 输入：项目 UUID。
- 输出：`{ projectId, reviews }`，从响应中抽取的评论数组。
- links：`store`、`comment`。

### comment

- 地址：`applaunchflow-46c14103@comment=<projectId>`
- 上游工具：`inspect_store`，参数 `{ projectId }`
- 输入：项目 UUID。
- 输出：`{ projectId, comments }`，由响应中的评论回复字段（如 `reply`、`response`、`replies`、`comments`）以及顶层回复数组抽取得到；抽取出的回复会附带所属 `reviewId`。
- links：`store`、`review`。

## 搜索能力

- 引擎身份：`group = gateway.search`，`name = applaunchflow`，`id = gateway.search:applaunchflow`。
- 输入：查询字符串 `query`，可选 `options.recallLimit`（默认 20）。
- 上游工具：`list_projects`，无业务参数。
- 中间转换：解包响应后读取 `projects` 数组；按项目 `name`、`category`、`platform` 做不区分大小写的包含匹配；仅保留 UUID 格式合法的项目 ID。
- 输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`，`ref` 为 `applaunchflow-46c14103@store=<projectId>`，`text` 为单行项目名称、分类与平台摘要。
- 失败：返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`，不伪造空数据。

## 必要的中间转换

- 响应解包：优先读取 `structuredContent`；没有时读取文本内容并 JSON 解析。若存在 `{ success: true, data }` 信封则取 `data`；`success: false` 视为错误。
- 工具错误：`ctx.mcp.call` 返回 `isError` 时直接抛错，不把错误文本当作对象。
- 地址校验：`projectId` 必须是标准 UUID；未知地址抛 `OBJECT_INVALID_REF`。
- 错误映射：包含 OAuth/未授权/401/403 等信息时映射为 `OBJECT_AUTH_REQUIRED`；包含 not found/404 时映射为 `OBJECT_NOT_FOUND`。
- 字段抽取：`inspect_store` 的响应结构在本次材料中没有完整 Schema，因此 release/review/comment 使用规范化键名（忽略大小写、下划线和连字符）递归查找数组。若上游实际字段名不同，需要调整 `index.mjs` 顶部的 `RELEASE_KEYS`、`REVIEW_KEYS`、`COMMENT_KEYS`。

## 部署

1. 将本包四个文件放入适配器目录并加载。
2. `gateway.yaml` 已为三个原生工具分别建立独立的 `adapter_only` 绑定：`inspect_store`、`get_store_listing`、`list_projects`，全部加入 `extensions.applaunchflow-46c14103.mcp_sources`。
3. 设置环境变量 `APPLAUNCHFLOW_AUTHORIZATION`，其值为完整的 Authorization 头内容，即 `Bearer <OAuth access token>`。
4. 重新加载网关配置后，通过 `gateway.search:applaunchflow` 搜索项目，或直接使用已知 `projectId` 构造对象地址。

## 凭据要求

- 上游为需要登录的托管 MCP，没有可无凭据直接读取的公开动态数据。
- 需要有效的 AppLaunchFlow OAuth 访问令牌；若读取商店账号、版本、构建、评论等数据，还需在仪表盘连接对应商店并具备 `stores:read` 权限。
- 令牌只通过环境变量占位符 `env:APPLAUNCHFLOW_AUTHORIZATION` 提供，本包不包含任何实际凭据。
- 若缺少令牌或权限，对象读取会抛出 `OBJECT_AUTH_REQUIRED`，搜索返回 `ok: false`。

## 未实测说明

- 当前环境未提供 AppLaunchFlow 凭据，因此未对线上 MCP 做真实调用验证。
- `inspect_store`、`get_store_listing`、`list_projects` 的入参依据材料中的工具名称和业务说明实现，其中仅传入 `projectId` 或空参数；若上游 Schema 还要求其他必填字段，需要按实际 Schema 调整。
- `inspect_store` 的完整响应 Schema 未出现在节选中，release/review/comment 的数组抽取属于基于文档描述和可见响应信封的兼容处理，未经真实响应验证。
- manifest 中的 UUID 示例仅用于展示地址格式，并非真实项目 ID；实际读取请使用搜索返回的 `store` 引用中的项目 ID，或替换为已知的真实 `projectId`。
