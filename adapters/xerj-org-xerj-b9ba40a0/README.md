# xerj-org-xerj-b9ba40a0

XERJ 单源适配器，只通过 `ctx.mcp.call` 只读调用上游 MCP 工具 `xerj_batch_search`。对外提供两类业务原子能力：

1. 搜索：返回候选文档引用。
2. `document` 对象读取：按索引名和文档 `_id` 冷启动读取指定文档。

适配器不预取关联内容，不执行跨索引分析、筛选、导出或写操作。

## 业务输入与输出

### 搜索

- 引擎 ID：`gateway.search:xerj-org-xerj-b9ba40a0`
- 引擎名称：`xerj-org-xerj-b9ba40a0`（与搜索运行时 `engine.name` 一致）
- 输入：
  - `query`：非空字符串。
  - `options.recallLimit`：召回数量，默认 10，限制在 1 到 100。
  - `options.index`：可选索引名或 glob，默认 `*`。依据仓库文档，MCP 的 `index` 参数接受索引名或 glob。
  - `options.signal`：在调用上游前检查是否已取消。
- 输出：
  - 成功：`{ ok: true, latencyMs, results: [{ ref, text }] }`
  - 失败：`{ ok: false, latencyMs, error: { kind: 'api', message } }`
- `ref` 形如：
  - `xerj-org-xerj-b9ba40a0@document=advisories/RUSTSEC-2021-0003`
- `text` 为单行文本，包含索引、文档 ID、标题或摘要，避免换行拆成多个候选。

上游调用参数：

```json
{
  "index": "*",
  "size": 10,
  "max_tokens": 1000000,
  "queries": [{ "key": "q", "query": "buffer overflow advisory" }]
}
```

转换逻辑：

- 从批量检索响应的单行 `results[0]` 中读取 `status`。
- `abstain` 转为成功的空候选列表。
- `error` 转为 `{ ok: false, ... }`。
- `hits` 中每个 `{ citation, hit }` 转为 `{ ref, text }`；引用使用 `hit._index`、`hit._id`，缺省回退到 `citation`。
- 响应形态不符合预期时返回失败，不把错误响应当成空结果。

### `document` 对象读取

- 地址格式：
  - `xerj-org-xerj-b9ba40a0@document=<index>/<url-encoded _id>`
- 示例：
  - `xerj-org-xerj-b9ba40a0@document=advisories/RUSTSEC-2021-0003`
- 解析：
  - 网关去掉首个 `@` 前的适配器前缀后，`resolve` 接收 `document=<index>/<id>`。
  - 在首个 `/` 处分隔索引名和文档 ID，再分别做 `decodeURIComponent`；编码非法时抛出 `OBJECT_INVALID_REF`。
- 上游调用参数：

```json
{
  "index": "advisories",
  "size": 1,
  "max_tokens": 1000000,
  "queries": [{ "key": "document", "identifier": "RUSTSEC-2021-0003", "field": "_id" }]
}
```

- 输出：

```json
{
  "type": "document",
  "data": {
    "index": "advisories",
    "id": "RUSTSEC-2021-0003",
    "source": {},
    "citation": { "_index": "advisories", "_id": "RUSTSEC-2021-0003" }
  }
}
```

- 校验：
  - 必须只有一行批量结果。
  - `status` 为 `hits` 时，只接受 `_id` 与地址中的 ID 完全一致、且 `_index` 与地址中的索引名一致的命中。
  - 不把第一个近似命中当成目标文档。
  - `abstain` 或没有匹配命中时抛出 `OBJECT_NOT_FOUND`。
  - `_source` 不是对象时抛错，不伪造文档字段。

## 上游工具与绑定

| 业务能力 | 上游工具 | 私有绑定 | 用途 |
|---|---|---|---|
| 搜索 | `xerj_batch_search` | `search.sources.xerj_batch_search` | 单查询召回文档候选 |
| `document` 读取 | `xerj_batch_search` | 同上 | 使用 `identifier` + `field: "_id"` 精确读取指定文档 |

仅实现上述能力。仓库中出现的 `xerj_code_search`、`xerj_map`、代码检索、ask、分类和索引管理接口没有在本适配器中暴露，因为所给节选没有足够完整的参数与响应 Schema；没有用空壳对象或猜测接口代替。

## 部署要求

1. 需要可用的 XERJ 服务节点。默认配置示例假定节点监听在 `http://127.0.0.1:9210`。
2. `gateway.yaml` 通过标准输入输出启动上游 MCP：

```sh
npx -y xerj@1.0.0-rc.100 mcp --url http://127.0.0.1:9210
```

如果实际节点地址或端口不同，修改 `gateway.yaml` 中 `--url` 的值。如果 npm 包名或版本与部署环境不一致，需改为实际发布版本；仓库节选中可见的版本线索包括 `v1.0.0-rc.99` 和 `rc.100`。

3. 示例 `document=advisories/RUSTSEC-2021-0003` 来自仓库批量检索基准中的 `advisories` 索引与 rust-vulns 数据包。默认空节点不会有该文档；要直接读取该示例，需先按仓库基准说明把对应数据导入索引名为 `advisories` 的节点。否则请将示例替换为部署节点中实际存在的 `_id` 与索引名。
4. 本适配器没有额外 npm 依赖，运行在网关提供的 JavaScript ESM 环境。

## 凭据要求

- 适配器代码不包含任何令牌、用户名或密码。
- 仓库基准在本地回环节点上关闭认证运行（如 `--insecure`、空 `XERJ_AUTH`）；在该条件下无需应用层凭据。
- 如果部署的 XERJ 节点启用了认证或位于远端，需要按 XERJ 的部署方式配置服务端与 `xerj mcp` 客户端的认证。所给节选没有给出该 MCP 工具的认证参数格式，因此本适配器不假设、也不存放认证信息。
- 所有调用只读；没有写操作。

## 未实测与边界说明

- 本适配器没有在真实 XERJ 节点上执行端到端实测；以下内容依据给定仓库节选推断，部署前需验证：
  - npm 包名 `xerj` 和版本 `1.0.0-rc.100`；
  - `xerj_batch_search` 的 `field: "_id"` 精确查询可用于按文档 `_id` 冷启动读取；
  - 搜索默认索引 glob `*` 在实际节点上的行为；
  - 示例索引 `advisories` 及其文档是否已导入目标节点。
- 搜索只返回候选引用和单行摘要，不返回完整文档；Agent 可继续按 `ref` 读取 `document`，或在 Python 中组合与筛选。
- `document` 返回上游 `_source` 原始内容；对象读取不自动读取关联对象、后续页或日志。
- 没有实现分页游标；搜索数量由 `recallLimit` 控制，上限为 100。
- 没有暴露 `database`、`model`、`api`、`citation`、`log`、`answer` 等独立对象类型；`citation` 信息作为 `document` 数据的一部分保留。
