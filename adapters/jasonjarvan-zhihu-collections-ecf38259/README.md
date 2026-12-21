# 知乎收藏夹适配器

适配器 ID：`jasonjarvan-zhihu-collections-ecf38259`

上游：`JasonJarvan/Zhihu-Collections-MCP`，修订版本 `9bf3dea52aacbd8352a43ce69c182f584e6f12f3`。上游是一个通过 stdio 提供 MCP 服务的 Python 项目，业务对象是配置在 `config.json` 中的知乎收藏夹，以及通过知乎页面或 API 读取的收藏夹信息。

本适配器只提供两类只读业务能力：

1. **搜索收藏夹**：按关键词返回候选收藏夹引用。
2. **读取收藏夹对象**：根据收藏夹 ID 冷启动读取文章计数和标题预览。

不提供导出 Markdown、下载图片、写日志文件等会产生文件输出的能力，也不把 `list_collections`、`export_collection` 逐项包装成业务对象或工具。

## 业务输入与输出

### 1. 搜索收藏夹

**业务输入**

- `query`：必填关键词。适配器只去除首尾空白，保留内部空格。
- `options.recallLimit`：可选，限制返回候选数量。
- 空关键词直接返回失败，不调用上游。

**业务输出**

成功时返回搜索引擎标准结构：

```json
{
  "ok": true,
  "latencyMs": 1,
  "results": [
    {
      "ref": "jasonjarvan-zhihu-collections-ecf38259@collection=343826248",
      "text": "知乎收藏夹：技术-效率工具（ID: 343826248）"
    }
  ]
}
```

`text` 为单行，包含收藏夹名称和 ID。结果按 `ref` 去重，再应用 `recallLimit`。

失败时返回：

```json
{
  "ok": false,
  "latencyMs": 1,
  "error": {
    "kind": "api",
    "message": "失败原因"
  }
}
```

**上游工具及中间转换**

- 上游工具：`search_collections`
- 调用参数：`{"keyword": "<query>"}`
- 上游返回的是面向人的 Markdown 文本，例如：
  - `🔍 搜索结果（关键词：...）：`
  - `1. **收藏夹名称**`
  - `   URL: https://www.zhihu.com/collection/343826248`
- 适配器解析每个编号条目和紧随其后的 `URL:` 行，从 URL 中提取数字 ID，再拼成 `collection` 引用。
- 上游明确返回“没有找到包含…”或“未找到配置的收藏夹”时，视为空结果。
- 上游返回“错误: …”或无法解析的文本时，按上游错误处理，不冒充空结果。
- 搜索只返回候选引用，不预取收藏夹详情。

**搜索范围说明**

搜索范围是上游 `config.json` 中的 `zhihuUrls`，匹配收藏夹名称和 URL，不区分大小写。未配置到该文件中的收藏夹不会被搜索到。由于配置中的 URL 通常都包含 `zhihu`，查询 `zhihu` 会按上游的普通子串语义匹配所有已配置收藏夹；这不是额外的通配符能力。

### 2. 读取收藏夹 `collection`

**业务输入**

- 引用：`jasonjarvan-zhihu-collections-ecf38259@collection=<数字ID>`
- 示例：`jasonjarvan-zhihu-collections-ecf38259@collection=343826248`
- 地址中的 `<数字ID>` 是知乎收藏夹数字 ID。

**业务输出**

返回 `type: "collection"`，`data` 字段如下：

| 字段 | 含义 |
| --- | --- |
| `id` | 上游返回的收藏夹 ID，字符串 |
| `url` | `https://www.zhihu.com/collection/<id>` |
| `articleCount` | 上游返回的文章数量 |
| `previewTitles` | 上游返回的文章标题预览数组，最多 5 条 |
| `previewTruncated` | `articleCount` 是否大于 `previewTitles.length` |

标题预览是行内数据，不生成单独的 article 对象或引用。本适配器不返回 `links`，因为上游只提供标题预览，没有提供可独立寻址的文章读取能力。

**上游工具及中间转换**

- 上游工具：`get_collection_info`
- 调用参数：`{"collection_url": "https://www.zhihu.com/collection/<id>"}`
- 上游从 URL 末尾解析收藏夹 ID，再读取收藏夹条目并返回类似文本：

```text
📊 收藏夹信息

🆔 收藏夹ID: 343826248
📝 文章数量: 42

📄 文章标题（前5个）：
  1. 标题一
  2. 标题二
  ... 还有 37 篇
```

- 适配器校验返回 ID 与请求 ID 一致，解析文章数量和编号标题行。
- 已知收藏夹 ID 时可以冷启动读取，不依赖之前的搜索或会话。
- 上游若返回“获取收藏夹信息失败: …”或“错误: …”，适配器抛出带 `OBJECT_UPSTREAM_ERROR` 的错误。
- 非法地址抛出 `OBJECT_INVALID_REF`。

## 上游工具清单与取舍

| 上游工具 | 是否读取上游数据 | 是否使用 | 说明 |
| --- | --- | --- | --- |
| `search_collections` | 是 | 是 | 实现搜索能力，读取上游 `config.json` 并匹配名称和 URL |
| `get_collection_info` | 是 | 是 | 实现 `collection` 对象读取 |
| `list_collections` | 是 | 否 | 没有单独暴露“列出全部配置”工具；可由搜索能力按关键词查询，查询 `zhihu` 可覆盖常规配置 URL |
| `export_collection` | 否，写入文件和下载资源 | 否 | 会导出 Markdown、下载图片并写入输出目录，不属于只读对象能力 |

## 部署

1. 获取上游仓库，放置在网关进程可访问的目录。推荐检出上述修订版本。
2. 安装 Python 依赖，至少保证 `mcp`、`requests`、`beautifulsoup4`、`lxml` 可用。按上游说明执行：
   - `python3 -m pip install -r requirements.txt`
3. 从上游 `config_examples.json` 复制并准备 `config.json`，在 `zhihuUrls` 中配置需要搜索的收藏夹，每项形如 `{"name": "显示名称", "url": "https://www.zhihu.com/collection/<id>"}`。
4. 网关的 `gateway.yaml` 使用 `python3 mcp_server.py` 启动每个 MCP 源。命令中的脚本路径、`config.json`、`cookies.json` 都是相对路径，因此**运行网关时的工作目录必须位于上游仓库根目录**（或者让启动 MCP 的进程继承该工作目录）。如果网关管理器不能设置工作目录，需要先在部署层切换到仓库根目录再启动网关。
5. 将本包的 `gateway.yaml` 片段合并到网关配置，并确保 `extensions` 下的键保持为 `jasonjarvan-zhihu-collections-ecf38259`。
6. 重新加载网关。`search` 下的两个源分别绑定 `search_collections` 和 `get_collection_info`，每个原生工具对应一个独立 stdio 实例。

上游在导入 `main.py` 时可能创建 `downloads/logs` 目录并写入本地调试日志；这与适配器调用的工具是否只读无关，但部署目录需要可写。生产环境建议限制该目录权限。

## 凭据要求

- 搜索只读取上游 `config.json`，不需要调用知乎网络接口。
- 读取公开收藏夹时，理论上可以不提供登录状态；但上游实际请求知乎页面或 API，可能受反爬、页面结构变化或网络限制影响。
- 读取私密收藏夹必须提供有效的知乎会话 Cookie：在上游仓库根目录创建自己的 `cookies.json`，格式为上游要求的对象数组，每项至少包含 `name` 和 `value`。
- 本包不包含任何实际凭据。不要复用上游仓库中提交的示例 Cookie；请使用自己账号当前有效的 Cookie。
- `gateway.yaml` 不需要为知乎 Cookie 设置环境变量，因为上游直接从当前工作目录读取 `cookies.json`。

## 未实测情况与已知限制

- 本次交付没有实际启动上游 MCP，也没有访问知乎网络，因此没有验证示例收藏夹 `343826248` 当前是否仍可公开访问、是否仍存在或是否返回哪些文章。
- `search_collections` 的搜索完全依赖上游 `config.json`；未配置的收藏夹无法通过搜索发现。适配器不读取或修改该配置文件。
- `get_collection_info` 返回的是格式化文本。适配器按当前源码中的文案和编号行格式解析；如果上游改变输出文案，适配器会报格式错误，而不是返回猜测数据。
- 上游 `get_collection_info` 只返回最多 5 条标题预览，不返回完整文章列表。适配器不调用会写文件的 `export_collection` 来补齐文章。
- 上游 `get_collection_info` 的底层获取逻辑在遇到 HTTP 错误或反爬时可能吞掉异常并返回 `articleCount: 0`，所以返回 0 不一定代表收藏夹确实为空。适配器只能按上游实际返回的文本呈现，无法区分“空收藏夹”和“上游读取失败后被折算为 0”。
- 读取较大的收藏夹时上游会分页拉取多个 API 页面，耗时可能较长；`get_collection_info` 源配置了 120 秒超时，仍可能不足。
- `export_collection` 未暴露、未测试；`list_collections` 未作为独立能力暴露。
- 未在目标网关环境中实测 `python3 mcp_server.py` 的启动、stdio 握手和工作目录行为；部署时必须确认网关实际工作目录为上游仓库根目录。
