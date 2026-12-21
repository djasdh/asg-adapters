# Postly 只读适配器（postly-9b2c853e）

本适配器只对外提供三类只读业务对象：`group`（Group Finder 群组候选）、`post`（发帖历史记录）、`user`（当前账号的业务名称），以及一个群组搜索入口。所有实际读取都通过 `ctx.mcp.call` 调用上游 Postly MCP 完成，不执行发帖、排程、修改线索、广告操作、计费或任何写入操作。

## 业务输入与输出

### 1. `group`：群组候选

- **业务输入**：地址 `postly-9b2c853e@group=finder?niche=<主题>&location=<可选地点>&n=<序号>`。
- **上游工具与操作**：私有绑定 `postly_op`，上游工具 `op`，操作名 `finder.search`，参数为 `niche` 与可选的 `location`。
- **中间转换**：`niche`、`location` 从地址的查询字符串解析并做 URL 解码；`n` 被校验为正整数。适配器重新调用同一查询，从上游返回的群组数组中精确取下第 `n` 项，不会在找不到时改取第一项。
- **输出**：`{ type: "group", data: 上游群组记录 }`。不补造上游没有返回的群组字段。
- **未找到**：序号超出上游返回数量时抛出 `OBJECT_NOT_FOUND`；地址不合法时抛出 `OBJECT_INVALID_REF`。由于不同账号的 Group Finder 结果不同，示例地址是可用格式且会在有结果的账号上定位到第一条候选，但在没有结果或未授权时不会伪造群组。

### 2. `post`：发帖历史记录

- **业务输入**：地址 `postly-9b2c853e@post=history?days=<天数>&tz=<可选时区>&n=<序号>`。
- **上游工具与操作**：私有绑定 `postly_op`，上游工具 `op`，操作名 `posting.history`，参数为 `days` 与可选的 `tz`。
- **中间转换**：解析并校验 `days` 为正整数、`tz` 为可选字符串、`n` 为正整数；调用上游发帖历史后从数组结果中精确取下第 `n` 项。该对象表示历史列表中的一条发帖活动记录，字段以上游实际返回为准。
- **输出**：`{ type: "post", data: 上游历史记录 }`。
- **未找到**：序号超出范围时抛出 `OBJECT_NOT_FOUND`。

### 3. `user`：当前账号业务名称

- **业务输入**：固定地址 `postly-9b2c853e@user=me`，不接受其他账号标识。
- **上游工具与操作**：私有绑定 `postly_op`，上游工具 `op`，操作名 `business.name`，无业务参数。
- **中间转换**：上游若返回对象则原样放入 `data`；若返回字符串则包装为 `{ value: ... }`，不编造账号字段。
- **输出**：`{ type: "user", data: 上游当前账号信息 }`。

### 4. 搜索入口

- **引擎身份**：`id = gateway.search:postly-9b2c853e`，`group = gateway.search`，`name = postly-9b2c853e`；manifest 中的 `search_engines[0].id` 与导出引擎的 `id` 一致。
- **业务输入**：自由文本查询。适配器把整段查询作为 `finder.search` 的 `niche`。
- **上游工具与操作**：`op` → `finder.search`。
- **中间转换**：从上游结果数组取前 `options.recallLimit` 条（默认 10，限制在 1 至 30），为每条生成 `postly-9b2c853e@group=finder?niche=<查询>&n=<序号>` 引用；`text` 只使用上游记录中的已有字段并压成单行。
- **输出**：成功时为 `{ ok: true, latencyMs, results: [{ ref, text }] }`；失败时为 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- **边界**：空查询返回空结果；上游没有结果时返回空数组，不生成不可解析的引用。

## 上游工具与转换说明

材料中的操作映射把读取操作列为 `finder.search`、`posting.history`、`business.name` 等 `op` 名称，并说明遇到未知操作时用 `op_help` 查看参数。本适配器据此只绑定通用的操作执行工具 `op`，由 `postly_op` 实例承载，并在适配器内把 `{ op, ...参数 }` 传给上游；只选择材料明确标为只读且与本任务对象相关的三个操作。

响应解析顺序为：优先读取 `structuredContent`，否则读取文本内容并尝试按 JSON 解析。`isError`、`ok: false`、含 `error` 字段或错误码的响应都会转为异常；认证类错误映射为 `OBJECT_AUTH_REQUIRED`，找不到类错误映射为 `OBJECT_NOT_FOUND`，其余映射为 `UPSTREAM_ERROR`。适配器不把工具错误包装成对象数据。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml`、`README.md` 放入同一个扩展包目录。
2. 网关加载 `gateway.yaml`，其中 `extensions.postly-9b2c853e.mcp_sources` 只引用 `search.sources.postly_op`。
3. 配置环境变量 `POSTLY_ACCESS_TOKEN`，值为当前 Postly 账号的有效 OAuth 访问令牌。网关会以 `Authorization` 请求头转发到上游 Streamable HTTP MCP 地址。
4. 不需要安装 npm 依赖，`index.mjs` 仅使用 Node.js 内置能力（`URLSearchParams`）和网关提供的 `ctx`。

## 凭据要求

上游只服务调用者自己的 Postly 账号。根据材料，上游使用 OAuth（含 PKCE 与动态客户端注册）登录；本适配器不内置客户端密钥，也不发起登录流程。部署方需要先在 Postly 完成授权，再把访问令牌放入 `POSTLY_ACCESS_TOKEN`。未授权、令牌过期或账号无权限时，读取会失败并映射为 `OBJECT_AUTH_REQUIRED`。本适配器没有也不需要任何公开无凭据的成功示例，因为上游数据全部属于私有账号。

## 未实测情况

以下内容未能在本次任务中实测，因为没有提供可用的 Postly 凭据、没有访问上游 MCP 服务，也没有获得服务端完整的工具清单和响应 JSON Schema：

- 通用执行工具的准确调用形状（当前按操作映射使用 `op` 工具与扁平 `{ op, ...参数 }`）以及真实返回字段结构；
- `finder.search`、`posting.history`、`business.name` 在各账号下的具体响应包装和字段名称；
- OAuth 令牌在网关 `Authorization` 请求头中的实际接受形式与过期刷新方式；
- 示例地址 `postly-9b2c853e@group=finder?niche=home+renovation&location=Tel+Aviv&n=1` 和 `postly-9b2c853e@post=history?days=30&n=1` 在真实账号上是否有对应序号的数据；若账号查询或历史为空，按设计返回 `OBJECT_NOT_FOUND`，不会返回伪造内容。

上线前应使用真实账号验证上述三点：工具调用形状、数组字段定位以及鉴权头。
