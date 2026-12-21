# Milk & Minutes 家庭喂养记录适配器

## 身份与范围

- 适配器 ID：`milk-minutes-baby-feeding-log-stash-2d96c065`。
- 上游平台与数据源是 Milk & Minutes 的 Personal Family Log MCP（`com.milkandminutes/family`），并非同仓库中无需登录的 Public Calculators MCP。
- 本适配器只读访问家庭喂养日志数据。不修改、不删除任何源日志，不把 `generate_report` 当作普通读取。
- 适配器声明的是业务对象能力，不按上游工具逐个暴露接口；`provides` 为空，因为没有可查证的全文搜索类上游工具。`children=all` 是“列出当前家庭可访问儿童”，不是搜索。

## 业务对象与输入输出

所有地址均为 `milk-minutes-baby-feeding-log-stash-2d96c065@<地址>`。`resolve` 收到的是 `@` 之后的地址部分。`childRef` 是上游签发的不透明字符串，不是数据库 ID，也不应自行构造。

| 对象 type | 地址形式 | 业务输入 | 上游调用 | 输出 |
| --- | --- | --- | --- | --- |
| `children` | `children=all` | 无业务参数；固定地址 `all` | `list_children({})` | `data.items` 是引用记录数组，每项 `{ref, text}`；`ref` 指向 `child` 对象，`text` 为上游返回的名字标签（缺失时退回 `childRef`） |
| `child` | `child=<encodeURIComponent(childRef)>` | 目标儿童的 `childRef` | 先 `list_children({})`，再按 `childRef` 精确匹配 | `data` 为上游返回的该儿童记录；`links.feed` 指向最近喂养，`links.daily` 指向当日摘要，不预取 |
| `feed` | `feed=<encodeURIComponent(childRef)>` | 目标儿童的 `childRef` | `get_last_feed({childRef})` | `data` 为上游返回的最近一次已完成喂养摘要原对象；`links.child` 指回该儿童 |
| `daily` | `daily=<encodeURIComponent(childRef)>` | 目标儿童的 `childRef` | `get_daily_summary({childRef})` | `data` 为上游返回的当日喂养与照护摘要原对象；`links.child` 指回该儿童 |

说明：

- `children` 集合中的 `childRef` 使用 `encodeURIComponent` 编码后生成引用；解析时解码。含特殊字符的 `childRef` 不会破坏地址。
- `child` 读取必须精确匹配列表中的 `childRef`，找不到时返回 `OBJECT_NOT_FOUND`，不会把近似匹配的第一项当作目标。
- `feed` 和 `daily` 只读取各自对应的摘要对象，不顺便读取其他对象。
- 上游错误、JSON 解析失败和认证失败均抛错；认证相关错误使用 `OBJECT_AUTH_REQUIRED`。

## 中间转换

1. 调用结果优先取 `structuredContent`；若不存在，则取 `content` 中类型为 `text` 的内容并解析为 JSON。`isError` 结果视为错误，不当作业务数据。
2. `children` 从常见信封中定位儿童数组（顶层数组、`children`、`items`、`results`、`data` 或 `data.items`），并验证每条记录都有非空字符串 `childRef`。
3. 集合行只输出指向 `child` 的引用和显示文本，不在集合结果中内嵌喂养摘要或趋势。
4. `childRef` 仅做地址编码、解码和精确匹配；本适配器不生成、不猜测内部 ID。

## 网关与部署

`gateway.yaml` 为三个只读原生工具分别建立一个 `adapter_only` 的 HTTP MCP 实例，全部挂在 `search.sources` 下，并由扩展键 `milk-minutes-baby-feeding-log-stash-2d96c065` 引用。扩展键与 manifest 的 `id` 完全一致。

上游端点：

- MCP：`https://parentingsuite-cardin.web.app/mcp`
- 受保护资源元数据：`https://parentingsuite-cardin.web.app/.well-known/oauth-protected-resource`
- 授权服务器元数据：`https://parentingsuite-cardin.web.app/.well-known/oauth-authorization-server`

## 凭据要求

- 上游要求 OAuth 2.1 + PKCE（S256）与动态客户端注册；没有可用的无凭据访问方式。
- 本适配器不实现 OAuth 登录流程，也不包含任何实际令牌。部署时必须通过网关外的 OAuth 流程为相应用户取得有效访问令牌，然后设置环境变量 `MILK_MINUTES_FAMILY_AUTHORIZATION`，其值必须是完整的授权头值，例如 `Bearer <access_token>`。
- `gateway.yaml` 中只使用 `env:MILK_MINUTES_FAMILY_AUTHORIZATION` 占位，不包含实际凭据。
- 令牌必须属于有权访问目标家庭儿童的看护人账号；家庭角色、儿童分配以及 Free/Pro 限额由上游服务端校验。

## 未实现及原因

- **搜索能力**：节选中没有可查证的搜索工具或查询参数，`provides` 保持为空，不提供 `engine`。
- **`trend` / `analyze_logs`**：节选只说明它按“用户选择的日志类别和周期”返回摘要，没有给出类别枚举、周期参数名或响应 Schema，因此不猜测这些参数，也不暴露趋势对象。
- **`pdf` / `generate_report`**：该工具被上游标记为非只读的临时导出动作，会写入临时文件并生成限时签名 URL，仅 Pro 可用；本适配器只允许通过 `ctx.mcp.call` 做只读读取，不能下载签名 URL，也不应伪装成普通对象读取。
- **`get_next_feed_prediction`、`get_stash_status`**：节选未给出可靠的入参 Schema（尤其是否必须传 `childRef` 或如何选择儿童），为避免猜测接口，本次未绑定、未声明对象。

## 未实测情况

- 未在真实 OAuth 账号下运行，未验证 `https://parentingsuite-cardin.web.app/mcp` 的在线响应。
- 节选未提供工具的完整 JSON Schema；`list_children` 的无参调用来自工具说明，`get_last_feed` 与 `get_daily_summary` 使用文档中明确命名的 `childRef` 作为入参。该参数名及响应信封结构仍需在有授权的环境中对照真实 Schema 验证。
- `children=all` 是固定集合地址，授权有效且家庭至少有一个可访问儿童时可返回数据。
- `child`、`feed`、`daily` 的示例地址使用 `opaque-child-ref` 作为格式占位，不能直接读取；真实地址应取 `children=all` 返回行中的 `ref`。
- `gateway.yaml` 的远端 HTTP、请求头和超时配置未在目标网关中实际加载验证。
