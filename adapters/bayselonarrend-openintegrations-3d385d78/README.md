# OpenIntegrations 文档方法适配器

适配器 ID：`bayselonarrend-openintegrations-3d385d78`

本适配器只读访问 OpenIntegrations 仓库提供的文档 MCP 服务，对外暴露“方法文档”这一业务对象，以及按库读取方法目录和读取文档索引总览的能力。所有操作均为只读查询，不执行任何集成库方法，也不需要外部服务凭据。

## 业务输入

### 对象地址

- `bayselonarrend-openintegrations-3d385d78@method=<库名>/<方法名>`
  - 读取一个方法文档，冷启动时直接调用上游 `get_method`。
  - 示例：`bayselonarrend-openintegrations-3d385d78@method=Telegram/SendMessage`
- `bayselonarrend-openintegrations-3d385d78@library=<库名>`
  - 读取一个集成库及其方法目录，冷启动时直接调用上游 `list_library_methods`。
  - 示例：`bayselonarrend-openintegrations-3d385d78@library=Telegram`
- `bayselonarrend-openintegrations-3d385d78@catalog=all`
  - 读取文档索引总览，冷启动时直接调用上游 `list_libraries`。

地址中的库名和方法名支持 URL 编码；上游按不区分大小写的方式匹配库名和方法名。

### 搜索

搜索能力由 `gateway.search:bayselonarrend-openintegrations-3d385d78` 提供。

- 输入：`query` 非空文本；`options.recallLimit` 用作召回数量提示，最终限制在 1 到 20 之间，未提供时使用 8。
- 查询内容可匹配方法名、标题、库名或描述，例如 `Telegram SendMessage`、`PostgreSQL query`。

## 业务输出

### 搜索输出

成功时返回：

```json
{
  "ok": true,
  "latencyMs": 1,
  "results": [
    {
      "ref": "bayselonarrend-openintegrations-3d385d78@method=Telegram/SendMessage",
      "text": "Telegram · SendMessage · 标题 · 描述"
    }
  ]
}
```

每个 `ref` 都可直接用于 `resolve`，返回对应的 `method` 对象；`text` 已压成单行。查询为空或上游调用失败时返回 `ok: false` 和 `error: {kind: "api", message}`。

### 对象输出

- `method`：`data` 为上游 `get_method` 返回的完整方法记录，包含所属库、方法名以及上游文档提供的方法信息。顶层 `links.library` 指向所属库对象，例如：
  - `links.library.ref = bayselonarrend-openintegrations-3d385d78@library=Telegram`
- `library`：`data` 包含 `library` 和 `methods` 数组，`methods` 是该库的方法目录条目。
- `catalog`：`data` 包含 `language`、`url` 和 `libraries` 数组，`libraries` 来自上游的库清单。

### 错误

- `OBJECT_INVALID_REF`：地址格式无法识别。
- `OBJECT_NOT_FOUND`：上游返回库不存在或方法不存在。
- 其他上游调用失败、返回格式异常会抛出普通错误或返回搜索 `ok: false`。

## 上游工具与中间转换

适配器只通过 `ctx.mcp.call` 调用以下只读工具：

1. `search_methods`
   - 输入：`{ query, limit }`。
   - 输出：方法候选数组。
   - 转换：把每一项的 `library` 和 `method` 转成 `method=<库名>/<方法名>` 的适配器引用，并拼接单行摘要文本，供搜索候选使用。
2. `get_method`
   - 输入：`{ library, method }`。
   - 输出：单个完整方法文档对象；不存在时上游返回 `Method not found: ...` 文本。
   - 转换：读取该对象作为 `method` 数据；根据返回的库名生成 `links.library` 引用；把上游的 `Method not found` 文本转为 `OBJECT_NOT_FOUND`。
3. `list_library_methods`
   - 输入：`{ library }`。
   - 输出：`{ library, methods }`；不存在时上游返回 `Library not found: ...` 文本。
   - 转换：读取为 `library` 对象；把 `Library not found` 转为 `OBJECT_NOT_FOUND`。
4. `list_libraries`
   - 输入：空对象。
   - 输出：`{ language, url, libraries }`。
   - 转换：读取为 `catalog` 对象。

调用只依赖地址或搜索参数，不依赖之前的搜索结果、会话状态或工具列表。关联的库对象通过 `links` 提供，不预取。

## 部署

`gateway.yaml` 为四个上游原生工具分别建立了私有 `adapter_only` MCP 源：

- `opi_docs_list_libraries` 绑定 `list_libraries`
- `opi_docs_list_library_methods` 绑定 `list_library_methods`
- `opi_docs_search_methods` 绑定 `search_methods`
- `opi_docs_get_method` 绑定 `get_method`

四个源都指向仓库中的文档 MCP 服务路径 `/mcp`，配置使用 `https://en.openintegrations.dev/mcp`。该地址依据仓库 `docs/mcp-server/server.mjs` 中的默认主机白名单、`/mcp` 路径以及文档站点域名推断；若目标环境使用俄文站点，可改为 `https://openintegrations.dev/mcp`。

仓库中的 `docs/mcp-server/server.mjs` 本身是 HTTP Streamable MCP 服务，不是 stdio 服务。若公网端点不可用，需要在网关所在环境自行启动该服务，并准备 `methods.json` 索引，例如通过 `node docs/mcp-server/server.mjs` 启动后把 `gateway.yaml` 的 URL 改为实际可访问的 `http://<host>:8787/mcp`。该服务依赖仓库内的 Node 依赖和已生成的 `methods.json`，适配器本身不启动它，也不把仓库代码复制进扩展包。

## 凭据要求

当前文档服务没有要求认证头或 API 密钥，因此 `gateway.yaml` 未配置请求头。如果部署方为端点增加了认证，应在对应传输配置中使用 `headers` 和 `env:变量名` 占位，不要把实际凭据写入文件或提交到仓库。

## 未实测情况

- 未在真实网关环境中实际调用 `https://en.openintegrations.dev/mcp`，也未验证该公网端点当前是否在线、是否需要额外认证或是否返回英文文档索引。
- 示例 `Telegram/SendMessage`、`Telegram` 依据上游工具描述中的库名示例和 OpenIntegrations 的 Telegram 方法命名推断，尚未对真实索引实测；如果实际索引中的方法名不同，需要以 `catalog=all`、`library=Telegram` 和搜索返回的真实引用为准。
- 错误映射、URL 编码和单行摘要逻辑已按上游源码中的返回结构实现，但尚未进行端到端联网测试。
- 上游工具返回的 `method` 详细字段以文档索引实际内容为准，适配器原样转交完整对象，不对字段做伪造成或补全。
