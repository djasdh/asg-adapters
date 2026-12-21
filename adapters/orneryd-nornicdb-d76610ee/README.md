# orneryd-nornicdb-d76610ee

本扩展包把 NornicDB 的 MCP 能力收敛为两个业务对象和一个检索入口：

- 一次查询返回 `memory` 候选引用；
- 已知 `memory` 引用时直接冷启动读取该记忆；
- 已知 `schema=current` 时直接读取当前图模式。

平台身份是 NornicDB；适配器身份固定为 `orneryd-nornicdb-d76610ee`。所有上游访问都经由 `ctx.mcp.call`，本包不直接访问 HTTP、文件或数据库驱动。

## 业务输入

### 1. 记忆检索

调用搜索运行时，传入自由文本查询。`options.recallLimit` 控制返回候选数量，缺省 10，限制在 1 至 50。`options.signal` 透传给上游调用。

上游工具：`search_memory`

必要参数转换：

```json
{"query": "用户查询原文", "limit": 10}
```

返回结果中的 `ref` 形如：

```text
orneryd-nornicdb-d76610ee@memory=<URL 编码后的记忆 ID>
```

`text` 为单行摘要，优先使用上游返回的 `content`、`text`、`memory`、`summary`、`title` 等正文字段，避免把多行内容拆成多个搜索候选。

### 2. 读取指定记忆

引用格式：

```text
orneryd-nornicdb-d76610ee@memory=<id>
```

`id` 必须进行 URL 编码，解析时由 `index.mjs` 执行 `decodeURIComponent`。随后调用：

上游工具：`get_memory`

参数：

```json
{"id": "解码后的记忆 ID"}
```

中间转换包括：

- 解包 MCP 的 `structuredContent`，或解析 `content[].text` 中的 JSON；
- 兼容上游可能把对象放在 `memory`、`node`、`result`、`data` 字段中的情况；
- 校验返回对象存在 `id`，且与请求的 ID 一致；
- 找不到、未授权、格式错误分别抛出带 `OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`、`UPSTREAM_INVALID_RESPONSE` 等 `code` 的错误。

成功返回：

```json
{
  "type": "memory",
  "data": { "id": "ml-intro", "content": "..." },
  "links": {
    "schema": {
      "ref": "orneryd-nornicdb-d76610ee@schema=current",
      "text": "当前图模式"
    }
  }
}
```

`schema` 只是关联链接，不预取。

### 3. 读取当前图模式

唯一地址：

```text
orneryd-nornicdb-d76610ee@schema=current
```

上游工具：`get_schema`

参数为空对象：

```json
{}
```

若上游返回结构化对象，则直接作为 `data`；若返回纯文本模式说明，则包装为 `{ "text": "..." }`；若返回数组，则包装为 `{ "items": [...] }`。返回类型为 `schema`。

## 业务输出

- 搜索成功：`{ "ok": true, "latencyMs": 数字, "results": [{ "ref": "...", "text": "..." }] }`
- 搜索失败：`{ "ok": false, "latencyMs": 数字, "error": { "kind": "api", "message": "失败原因" } }`
- 对象读取成功：`{ "type": "memory" | "schema", "data": {...}, "links"?: {...} }`
- 对象读取失败：抛出 `Error`，必要时带 `code`。

跨对象筛选、组合、统计和导出不在本包实现，由 Agent 在 Python 中完成。

## 部署

1. 启动 NornicDB HTTP 服务并启用 MCP，默认 HTTP 端口为 `7474`。本包按 NornicDB MCP 的 HTTP 入口 `http://localhost:7474/mcp` 配置。
2. 设置环境变量 `NORNICDB_MCP_AUTHORIZATION`，值为完整的 `Authorization` 头内容，例如 `Bearer <token>` 或 `Basic <base64>`。该变量只保存引用，不在仓库中写入实际凭据。
3. 若 NornicDB 运行在无认证模式，请删除 `gateway.yaml` 中三个来源的 `headers.Authorization` 配置；若地址或端口不同，同步修改 `transport.url`。
4. 将 `gateway.yaml` 片段合并到网关的 `search.sources` 与 `extensions`。`extensions` 的键必须保持为带连字符的 `orneryd-nornicdb-d76610ee`，不能改写为下划线。
5. `nornicdb_search_memory`、`nornicdb_get_memory`、`nornicdb_get_schema` 都是私有 `adapter_only` 绑定，分别对应一个原生 MCP 工具，不直接对外暴露。

## 凭据与示例条件

- 默认部署需要上述 `Authorization` 环境变量；适配器源码和配置中不含实际密钥。
- `memory=ml-intro` 来自 NornicDB 仓库 `cmd/eval` 的演示数据。只有在目标数据库执行过 `go run ./cmd/eval -create-sample` 或存在同 ID 节点时才能直接读到；它用于展示真实引用格式。若目标库没有该节点，请先从搜索结果取得实际存在的 `id`。
- `schema=current` 不依赖预置数据，只要上游 `get_schema` 工具可用即可读取。

## 上游工具与未实测说明

| 对外能力 | 私有来源键 | 上游工具 | 关键参数 |
| --- | --- | --- | --- |
| 记忆搜索 | `nornicdb_search_memory` | `search_memory` | `query`, `limit` |
| 读取记忆 | `nornicdb_get_memory` | `get_memory` | `id` |
| 读取图模式 | `nornicdb_get_schema` | `get_schema` | `{}` |

本包未在真实 NornicDB 实例上实测。提供的节选未包含 `pkg/mcp/tools.go` 的完整内容，因此上游工具名、参数名、返回字段以及 HTTP MCP 路径需要在部署前用 NornicDB 实际实例的 `tools/list` 和一次 `get_schema` 调用核对；若实际名称不同，只需同步修改 `gateway.yaml` 中的工具绑定以及 `index.mjs` 中对应的调用名，业务引用格式和外部能力保持不变。鉴权失败、工具不存在、返回非 JSON、返回多个记忆对象、记忆 ID 不一致等情况都会作为错误返回，不会用空壳数据冒充对象。
