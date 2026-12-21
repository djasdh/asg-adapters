# China PolicySignal 适配器

- adapterId：`china-policysignal-227a79d4`
- 上游 MCP：`https://policy-signal.onrender.com/mcp`
- 版本：`0.1.0`
- 提供能力：业务检索、`article` 对象读取、`document` 对象读取

## 一、业务输入

### 1. 文献检索

通过搜索能力提交自然语言检索词，例如：

- `二十届三中全会 决定`
- `习近平 自信自立`
- `新质生产力 政策文件`

可选的召回数量由 `options.recallLimit` 表达，适配器将其限制在 1 至 20 之间，默认 10。检索词不能为空。

### 2. 读取文章对象

地址格式：

`china-policysignal-227a79d4@article=<id或标题>`

例如：

`china-policysignal-227a79d4@article=习近平：必须坚持自信自立`

### 3. 读取文件对象

地址格式：

`china-policysignal-227a79d4@document=<id或标题>`

例如：

`china-policysignal-227a79d4@document=中共中央关于进一步全面深化改革、推进中国式现代化的决定`

地址中的标题可以使用 URL 编码，也可以使用原始中文标题。

## 二、业务输出

### 1. 检索输出

成功时返回：

```json
{
  "ok": true,
  "latencyMs": 123,
  "results": [
    {
      "ref": "china-policysignal-227a79d4@document=...",
      "text": "标题 — 摘要或片段"
    }
  ]
}
```

每条结果的 `text` 均为单行文本，避免被网关拆分为多个候选。检索没有命中时返回 `ok: true` 和空数组。上游调用失败或检索词为空时返回 `ok: false`，并给出 `error.kind: "api"` 和失败原因。

### 2. 对象读取输出

成功时返回：

```json
{
  "type": "article",
  "data": { }
}
```

或：

```json
{
  "type": "document",
  "data": { }
}
```

`data` 保存上游返回的原始对象内容，不虚构字段。上游未返回有效对象时抛出错误；地址格式错误使用 `OBJECT_INVALID_REF`，未找到或匹配不唯一时使用 `OBJECT_NOT_FOUND` 或 `OBJECT_AMBIGUOUS`，上游要求认证时使用 `OBJECT_AUTH_REQUIRED`。

## 三、上游工具及中间转换

本适配器仅通过 `ctx.mcp.call` 只读访问以下私有绑定：

- `china_policysignal_search_articles` → 上游 `search_articles`
- `china_policysignal_get_article` → 上游 `get_article`
- `china_policysignal_search_documents` → 上游 `search_documents`
- `china_policysignal_get_document` → 上游 `get_document`

中间转换如下：

1. 检索时分别调用文章检索和文件检索工具，参数为 `{ "query": 检索词, "limit": 数量 }`，再将两路结果合并、按引用去重。
2. 上游结果支持数组或 `results`、`items`、`documents`、`articles`、`data` 等常见包装字段；适配器从中提取记录，并读取 `id`、`_id`、`document_id`、`article_id`、`uuid`、`slug` 等标识字段，以及 `title`、`name`、`headline`、`subject` 等标题字段。
3. 摘要或片段依次读取 `summary`、`excerpt`、`content`、`text`、`body`、`description`，压缩为单行后拼入候选文本。
4. 搜索引用优先使用上游对象标识；没有标识时使用标题。地址解析后，若值符合常见 ID 形式，则直接调用对应对象的读取工具，参数为 `{ "id": 标识 }`。
5. 若地址值是中文标题或包含空格的标题，则先在对应类型的检索工具中精确查找标题，只有唯一匹配时才使用其上游标识继续读取；没有标识但返回了正文片段时返回该记录；匹配不到或匹配到多个不同对象时停止。
6. 读取结果会解开 `article`、`document`、`item`、`result`、`data` 等包装层，并验证结果包含可识别的对象字段。

跨对象组合、筛选、统计和导出不在适配器内实现，由 Agent 根据返回对象自行处理。

## 四、部署与凭据要求

- 将 `gateway.yaml` 片段合并到网关配置中，保留 `search.sources` 下的四个 MCP 源，并确保 `extensions` 键严格为 `china-policysignal-227a79d4`。
- 上游使用 Streamable HTTP，端点固定为 `https://policy-signal.onrender.com/mcp`，每个原生工具分别绑定一个源。
- 部署环境需要能够访问 `policy-signal.onrender.com`，并允许 30 秒调用超时。
- 所提供的注册表信息未显示需要 API Key、OAuth 或其他登录凭据，因此当前配置不添加认证请求头。若目标部署实例实际启用了认证，需要由网关侧增加相应的凭据环境变量或认证配置，本包不包含任何实际凭据。
- 若上游服务对公网完全开放但部署时出现冷启动延迟，应结合网关的超时和重试策略处理，不建议把读取失败伪装成空结果。

## 五、未实测情况与注意事项

- 输入材料只提供了上游 MCP 地址、服务描述和对象类型，没有提供服务端工具清单、工具输入 Schema 或完整响应样例。本包按 `search_articles`、`get_article`、`search_documents`、`get_document` 这些工具名以及 `query`、`limit`、`id` 参数进行实现，属于待部署核验项，尚未在真实上游上实测。
- 实际部署前应先通过网关或 MCP 客户端确认上述原生工具名、参数名和返回包装字段。若上游实际工具名或参数不同，需要同步修改 `gateway.yaml` 的 `tool` 字段和 `index.mjs` 中的 `META`、`SEARCH_SOURCES` 及调用参数。
- 检索能力会同时调用文章检索和文件检索；只要其中一个成功就返回合并结果，两个都失败才整体报错。若上游只提供一个检索工具，需要调整该聚合策略。
- `article` 与 `document` 的示例地址使用公开标题而非内部 ID，以便不虚构上游标识；这些地址能否直接解析取决于上游检索索引中是否存在标题完全一致的记录。
- 未对响应中的 `links` 做额外构造，避免生成无法解析的引用；也未实现任何写操作、登录、导出或跨对象分析。
- 若上游工具返回错误、空对象或无法识别的非对象文本，本适配器会失败，不会把错误文本当作业务对象返回。
