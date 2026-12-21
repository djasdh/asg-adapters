# AI Leaders 社区开发者文档适配器

## 概述

- 适配器 ID：`ai-leaders-community-docs-b8906d9b`
- 上游 MCP：`https://aileaders.community/api/mcp/docs`（Streamable HTTP）
- 业务对象：`document`
- 业务能力：文档搜索、按文档 ref 读取指定文档
- 平台身份：上游是 AI Leaders Community 的开发者文档 MCP；适配器身份由本扩展包 ID 表示，二者不混用。

本扩展包只实现能从上游证据确认的文档读取能力。仓库元数据虽列出 `group`、`api`、`event` 等对象名，但节选中的文档 MCP 只公开 `search_docs` 与 `get_doc`，没有给出其他对象的工具或 Schema，因此不声明无法落地的对象。

## 业务输入与输出

### 1. 搜索文档

搜索能力注册为：

- 引擎 ID：`gateway.search:ai-leaders-community-docs-b8906d9b`
- 引擎名：`ai-leaders-community-docs-b8906d9b`
- 查询参数：`query`（必填业务文本）
- 召回数：运行时读取 `options.recallLimit`，缺省为 10，并限制在 1–50

输出为搜索结果候选列表，每项包含：

- `ref`：`ai-leaders-community-docs-b8906d9b@document=<编码后的文档 id>`
- `text`：单行文本，由文档标题与摘要类字段拼接而成

调用者拿到 `ref` 后可直接调用对象读取，不依赖之前的搜索、工具列表、会话或对话。

### 2. 读取文档

地址格式：

```text
ai-leaders-community-docs-b8906d9b@document=<id>
```

示例：

```text
ai-leaders-community-docs-b8906d9b@document=developers
```

读取成功返回：

```json
{
  "type": "document",
  "data": {}
}
```

`data` 为上游 `get_doc` 返回的文档对象。地址格式错误时抛出 `OBJECT_INVALID_REF`；上游明确表示不存在时抛出 `OBJECT_NOT_FOUND`；上游要求认证时抛出 `OBJECT_AUTH_REQUIRED`；其他失败抛出普通错误。

## 上游工具与中间转换

### `search_docs`

- 绑定名：`ai_leaders_community_docs_search_docs`
- 调用参数：`{ "query": "<业务查询文本>" }`
- 不向上游传递召回数；本地按 `options.recallLimit` 截断结果。
- 响应解析：优先使用 `structuredContent`；否则读取文本内容并尝试解析为 JSON；纯文本则作为无结果列表处理。
- 列表解析：兼容数组以及 `results`、`items`、`docs`、`data` 字段中的数组。
- 标识提取：依次尝试 `id`、`doc_id`、`slug`、`path`、`url`。
- 文本清洗：把标题、摘要、描述等字段合并为单行，避免换行把候选拆开。
- 只为能提取到标识的条目生成 ref。

### `get_doc`

- 绑定名：`ai_leaders_community_docs_get_doc`
- 调用参数：`{ "id": "<从 ref 解码出的文档 id>" }`
- 响应解析：优先使用 `structuredContent`；否则解析文本内容为 JSON；若上游返回纯文本，则包装为 `{ "content": "..." }`。
- 校验：返回结果必须是对象且不能是数组，否则抛错。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入同一扩展目录。
2. 将 `gateway.yaml` 的 `search.sources` 与 `extensions` 片段合并到网关配置。
3. 确保网关能够访问 `https://aileaders.community/api/mcp/docs`。
4. 无需安装 npm 依赖，也无需运行本地 stdio 进程。

## 凭据要求

上游文档 MCP 为公开只读服务，证据说明无需账号或 API Key。`gateway.yaml` 未配置认证头，也不包含任何实际凭据。

## 未实测情况

- 本扩展包未在真实网关上联网执行验证。
- 节选给出了文档 MCP 的地址与工具名 `search_docs`、`get_doc`，但没有附上这两个工具的完整输入 Schema 与真实响应样例。当前实现按最小参数约定发送 `{query}` 与 `{id}`；部署前应通过上游 `tools/list` 或真实调用核对参数名与返回字段。
- 示例地址中的文档 id `developers` 来自证据中的开发者文档入口路径，未实测其是否被 `get_doc` 接受；实际可用 id 以 `search_docs` 返回的标识为准。
- 未实现 `group`、`api`、`event` 对象，因为节选没有提供对应上游工具或可验证的读取路径。
