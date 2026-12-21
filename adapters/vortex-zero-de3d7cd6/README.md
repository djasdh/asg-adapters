# Vortex Zero 单源适配器（vortex-zero-de3d7cd6）

## 1. 能力范围

本包把 Vortex Zero 的远端 Streamable HTTP MCP 只读封装为三类业务对象与一个搜索入口：

| 对象/能力 | 类型 | 是否需要凭据 | 说明 |
| --- | --- | --- | --- |
| `icon` | 对象 + 搜索 | 否 | 从 Lucide / Heroicons 图标库按 `set` 与 `name` 精确读取单个图标。 |
| `chat` | 对象 | 是 | 读取指定在线客服聊天盒的收件箱。需要 `box_id` 与 `owner_token`。 |
| `form` | 对象 | 是 | 读取指定表单的提交收件箱。需要 `form_id` 与 `owner_token`。 |
| 图标搜索 | `gateway.search` 引擎 | 否 | 按关键词返回可冷启动读取的 `icon` 候选引用。 |

### 未实现 `api` 对象的原因

任务元数据列出了 `api`，但节选中与 mock API 相关的唯一 MCP 工具是 `vortexzero_create_mock_endpoint`，属于创建型写入操作；公开的 `GET /api/mock/<id>` 又不能通过 `ctx.mcp.call` 访问，且没有证据表明存在读取 mock 端点配置或内容的只读 MCP 工具。因此本包不声明 `api`，避免用空壳或写入工具冒充只读对象。

## 2. 业务输入与输出

### 2.1 图标搜索

- 引擎标识：`gateway.search:vortex-zero-de3d7cd6`
- 业务输入：
  - `query`：必填，图标关键词，例如 `shield`、`arrow right`、`sparkles`。
  - `options.recallLimit`：可选，召回数量，限制为 1–20，缺省 8。
  - `options.signal`：可选，取消信号。
- 业务输出：
  - 成功：`{ ok: true, latencyMs, results: [{ ref, text }] }`。
  - `ref` 形如 `vortex-zero-de3d7cd6@icon=lucide:shield`。
  - `text` 为单行图标名称、图标集与许可证信息。
  - 失败：`{ ok: false, latencyMs, error: { kind: 'api', message } }`。
- 上游工具：`vz_find_icon` → `vortexzero_find_icon`。
- 调用参数：`{ query, set: "all", limit }`。
- 中间转换：
  - 去掉查询词换行并限制长度。
  - 从上游结果中提取 `icons`、`results`、`items`、`data` 或顶层数组。
  - 校验 `set` 只能是 `lucide` / `heroicons`，`name` 只保留可安全放入地址的字符。
  - 按 `set:name` 去重，生成 `icon=<set>:<name>` 引用。
  - 只返回候选，不预取图标详情。

### 2.2 读取单个图标

- 引用格式：`vortex-zero-de3d7cd6@icon=<set>:<name>`
- 示例：`vortex-zero-de3d7cd6@icon=lucide:shield`
- 业务输入：已知 `icon` 引用，无需先调用搜索。
- 业务输出：`{ type: "icon", data: <上游返回的图标记录> }`，包含上游提供的 `name`、`set`、`license`、`svg`、`jsx` 等字段。
- 上游工具：`vz_find_icon` → `vortexzero_find_icon`。
- 调用参数：`{ query: name, set, limit: 20 }`。
- 中间转换：
  - 解析引用中的 `set` 与 `name`，`set` 不区分大小写，`name` 保留原始大小写以匹配上游返回值。
  - 在搜索结果中查找 `set` 与 `name` 同时精确相等的记录。
  - 找不到唯一目标时抛出 `OBJECT_NOT_FOUND`，不把近似结果的第一项当成指定图标。

### 2.3 读取聊天收件箱

- 引用格式：`vortex-zero-de3d7cd6@chat?box_id=<box_id>&owner_token=<owner_token>`
- 业务输入：引用中的 `box_id` 与 `owner_token`，两者都必须经过 URL 编码。
- 业务输出：`{ type: "chat", data: <上游返回的收件箱数据> }`。
- 上游工具：`vz_chat_inbox` → `vortexzero_chat_inbox`。
- 调用参数：`{ box_id, owner_token }`。
- 中间转换：
  - 用 `URLSearchParams` 解析查询串并做百分号解码。
  - 缺少 `box_id` 或 `owner_token` 时返回 `OBJECT_INVALID_REF`。
  - 将上游完整结果放入 `data`，不在适配器内筛选消息或预取关联对象。

### 2.4 读取表单提交

- 引用格式：`vortex-zero-de3d7cd6@form?form_id=<form_id>&owner_token=<owner_token>`
- 业务输入：引用中的 `form_id` 与 `owner_token`，两者都必须经过 URL 编码。
- 业务输出：`{ type: "form", data: <上游返回的表单提交数据> }`。
- 上游工具：`vz_read_submissions` → `vortexzero_read_submissions`。
- 调用参数：`{ form_id, owner_token }`。
- 中间转换：
  - 用 `URLSearchParams` 解析查询串并做百分号解码。
  - 缺少 `form_id` 或 `owner_token` 时返回 `OBJECT_INVALID_REF`。
  - 将上游完整结果放入 `data`，不在适配器内导出、统计或筛选提交。

## 3. 错误处理

- 上游 MCP 返回 `isError`、空响应或无法解析的图标列表时抛出错误，不把错误文本包装成业务对象。
- 错误文本包含 `unauthorized`、`forbidden`、`401`、`403`、`owner_token`、`missing token`、`invalid token/key` 等时映射为 `OBJECT_AUTH_REQUIRED`。
- 错误文本包含 `not found`、`404`、`不存在` 时映射为 `OBJECT_NOT_FOUND`。
- 其他上游错误映射为 `OBJECT_UPSTREAM_ERROR`。
- 搜索入口捕获所有异常并返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 取消信号在调用前检查；取消错误码为 `OBJECT_CANCELLED`。

## 4. 部署与网关绑定

将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 放入网关扩展目录。`gateway.yaml` 已提供三个独立的 `adapter_only` 私有源：

- `vz_find_icon` 绑定 `vortexzero_find_icon`
- `vz_chat_inbox` 绑定 `vortexzero_chat_inbox`
- `vz_read_submissions` 绑定 `vortexzero_read_submissions`

三个源均使用远端 Streamable HTTP 传输：

- URL：`https://vortexzero.com/mcp`
- 无需认证头
- 超时：30000 ms

扩展键必须保持为 `vortex-zero-de3d7cd6`，`mcp_sources` 只引用上述三个源。代码不依赖 npm 包、文件系统或环境变量。

## 5. 凭据要求

- 图标搜索与图标读取为公开零认证能力，不需要 API Key、Cookie 或登录。
- 聊天与表单读取需要对象创建后返回的 `box_id` / `form_id` 及私有 `owner_token`。创建工具是写入操作，本适配器不暴露，也不自动创建对象。
- `owner_token` 属于敏感凭据，会出现在引用查询串中；不要提交到 Git、写入日志或公开分享。
- 引用中的 `box_id`、`form_id`、`owner_token` 应使用 `encodeURIComponent` 编码，尤其是包含 `+`、`/`、`&`、`=` 的 token。
- `manifest` 中 `chat` 与 `form` 的示例是占位格式 `YOUR_BOX_ID` / `YOUR_FORM_ID` / `YOUR_OWNER_TOKEN`，不是实际可用凭据；替换为真实值后才能读取。

## 6. 未实测说明

- 本包在无网络、无真实 MCP 会话的环境中编写，未对 `https://vortexzero.com/mcp` 发起实际调用。
- 图标示例 `vortex-zero-de3d7cd6@icon=lucide:shield` 依据节选文档中 Lucide 图标库说明选取，预期可零凭据读取，但未实测确认该名称在上游结果中的精确拼写与排序。
- 上游响应结构未在节选中给出完整 Schema。实现兼容 `structuredContent`、JSON 文本，以及图标列表位于顶层数组、`icons`、`results`、`items` 或 `data` 下的情况；若实际返回其他包装结构，会显式报错而不会伪造数据。
- `chat` 与 `form` 的读取因没有真实 `box_id`、`form_id`、`owner_token` 而未实测；认证错误与不存在错误的文本映射属于防御性处理，实际错误文案可能不同。
- 未实现 `api` 对象的理由见第 1 节。
