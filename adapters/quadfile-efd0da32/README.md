# Quadfile 单源适配器（quadfile-efd0da32）

## 平台与适配器身份

- 上游平台：Quadfile MCP，远端地址 `https://www.quadfile.org/api/mcp`。
- 适配器 ID：`quadfile-efd0da32`，与 manifest 的 `id` 和 `gateway.yaml` 的 `extensions` 键完全一致。
- 搜索运行时身份：`engine.group = "gateway.search"`，`engine.name = "quadfile-efd0da32"`，`engine.id = "gateway.search:quadfile-efd0da32"`，三者在 manifest 与代码中保持一致。

## 业务输入

### 搜索

- 入口：`engine.runtime.search(query, options, ctx)`。
- 业务输入：自然语言查询 `query`，例如学校名、缩写或 slug。
- 可选输入：`options.recallLimit` 控制向 Quadfile 请求的候选数量；适配器将其限制在 1 到 50，未提供或非法时默认 10。
- 取消信号：`options.signal` 原样传给上游 MCP 调用。

### 对象读取

- 地址格式：`quadfile-efd0da32@school=<school_id>`。
- 业务输入：精确的 Quadfile 学校 slug，示例 `quadfile-efd0da32@school=harvard`。
- 该读取不依赖先前的搜索结果、会话、工具列表或对话，可由已知引用直接冷启动。

## 业务输出

### 搜索

返回单行文本候选数组，每条记录包含：

- `ref`：`quadfile-efd0da32@school=<school_id>`，可直接交给对象读取。
- `text`：学校名称、`school_id`、城市/州，以及上游给出的最新 CDS 学年、覆盖状态、本科生人数等可用摘要；所有换行和连续空白会折叠为单行。

成功时返回 `{ ok: true, latencyMs, results }`；上游失败或查询为空时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`，不会把工具错误当成学校对象。

### 对象读取

返回 `{ type: "school", data }`，`data` 是上游搜索结果中 `school_id` 与地址完全一致的原始学校记录。找不到精确学校时抛出 `OBJECT_NOT_FOUND`；地址格式错误时抛出 `OBJECT_INVALID_REF`；上游工具错误或无法解析的响应会直接抛错。适配器不会把近似匹配的第一项当成指定学校。

## 上游工具与中间转换

本适配器只绑定并调用一个上游只读工具：

- `search_schools`：用于关键词搜索，也用于按精确 slug 读取学校对象。

转换流程如下：

1. 调用 `ctx.mcp.call("search_schools", { query, limit }, { signal })`。
2. 从 MCP 响应中读取 `structuredContent`；若没有，则解析 `content[]` 中的文本 JSON，并兼容被说明文字包裹的 JSON 片段。
3. 在结果对象中递归查找包含字符串 `school_id` 或 `slug` 的学校记录，按学校 ID 去重。
4. 搜索时只为每条学校记录生成引用和单行摘要，不预取其他关联对象。
5. 对象读取时用学校 slug 作为 `query` 调用 `search_schools`，再只接受 `school_id` 精确相等的记录。

## 提供的业务对象与未暴露内容

- `school`：唯一声明的业务对象类型，引用语法为 `quadfile-efd0da32@school=<school_id>`，示例为 `quadfile-efd0da32@school=harvard`。
- 材料中的 `access-token`、`api`、`dataset`、`document` 是注册信息中的分类条目，没有给出可直接读取这些对象的 MCP 工具输入输出契约。因此本适配器不声明、不伪造这些对象，也不实现写入、凭据管理、跨校比较、批量导出或后台管道操作。
- 学校记录中的其他字段原样保留在 `data` 中，可在 Agent 侧进一步筛选或与后续读取结果组合。

## 部署方式

将四个文件放入扩展包的对应位置后，由 ASG 网关加载：

- `asg-extension.json`：声明搜索入口、`school` 对象和搜索运行时身份。
- `index.mjs`：ESM 单文件实现，无第三方依赖。
- `gateway.yaml`：为 `search_schools` 建立私有 `adapter_only` 绑定，并使用远端 HTTP MCP 传输。
- `README.md`：本说明。

部署前确认网关能够访问 `https://www.quadfile.org/api/mcp`，并允许最长 30 秒的只读工具调用。

## 凭据要求

上游说明为只读、无需 API key；`gateway.yaml` 未配置任何认证头或环境变量密钥。部署环境仍需满足网关自身的 MCP 调用与网络出站要求。

## 实测情况与已知假设

- 未在真实 ASG 网关或线上 Quadfile 服务上实测；本包依据给定材料中的服务器声明、仓库说明和示例编写。
- 材料明确给出了 MCP 工具名 `search_schools` 以及学校 slug 搜索、精确 slug 排序等语义，但没有附上该工具的完整 JSON Schema。本实现按 `{ query, limit }` 调用该工具；若线上实际参数名不同，需要在 `searchSchools` 中调整参数映射。
- 结果解析兼容 `structuredContent` 和文本 JSON 两种常见 MCP 返回形式，但未验证线上返回是否总为这两种形式之一。
- 对象读取复用同一只读搜索工具并要求 `school_id` 精确匹配，以避免依赖未在材料中出现的专用详情工具；如果上游搜索对 slug 的处理发生变化，需要重新验证 Example `quadfile-efd0da32@school=harvard`。
