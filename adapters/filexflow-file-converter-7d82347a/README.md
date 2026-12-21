# FilexFlow 文件转换目录适配器

适配器 ID：`filexflow-file-converter-7d82347a`

上游：FilexFlow file converter（`com.filexflow/filexflow`，npm 包 `filexflow-mcp`，远端 MCP `https://filexflow.com/mcp/`）。

本适配器只读访问上游，并把可验证的公开读取能力建模为“转换目录条目”对象 `conversion`。它不执行文件转换，不下载结果文件，也不把转换后的文件伪装成 PDF、图片或普通文件对象。

## 业务输入

1. **搜索转换目录**
   - 入口：`engine.runtime.search(query, options, ctx)`。
   - 输入：`query` 为关键词字符串，按空白分词，所有词都必须在同一条转换定义的 JSON 文本中出现；`options.recallLimit` 为召回上限，默认 10，最大 50。
   - 用途：查找适合某个输入/输出格式或用途的转换定义，例如 `pdf to word`、`compress pdf`、`image to pdf`。
   - 返回候选的 `ref` 形如 `filexflow-file-converter-7d82347a@conversion=3`，其中数字是本次目录读取结果中的 1 起始位置。

2. **按地址读取一项转换定义**
   - 地址：`filexflow-file-converter-7d82347a@conversion=<n>`。
   - 示例：`filexflow-file-converter-7d82347a@conversion=1`。
   - `n` 必须是正整数，表示转换目录中的第 `n` 项。适配器每次都会重新调用上游目录工具，因此不依赖之前的搜索、会话或缓存。

本适配器不提供搜索以外的业务动作。上游的 `convert_file` 会提交文件并可能产生费用，属于写入/计费操作；`get_conversion_result` 需要上游任务生成的 `job_ref`，而材料没有给出可用的真实 `job_ref` 示例。因此本适配器不暴露转换任务、任务结果文件或 PDF/图片文件对象。需要执行转换时，由 Agent 根据本目录返回的转换定义决定，并直接走 FilexFlow 的官方接口或工具。

## 业务输出

### 搜索

成功返回：

```json
{
  "ok": true,
  "latencyMs": 12,
  "results": [
    {
      "ref": "filexflow-file-converter-7d82347a@conversion=3",
      "text": "转换目录 #3: {...上游条目内容...}"
    }
  ]
}
```

- `text` 为单行文本，包含转换定义原始字段的紧凑 JSON，便于 Agent 判断输入类型、输出类型、选项与价格。
- 没有匹配项时返回空数组，不擅取首项。
- 错误返回 `{ "ok": false, "latencyMs": 0, "error": { "kind": "api", "message": "失败原因" } }`。

### 对象读取

成功返回 ASG 对象：

```json
{
  "type": "conversion",
  "data": {
    "ordinal": 1,
    "total": 34,
    "...": "上游转换定义字段"
  }
}
```

- `ordinal`：该条目在本次目录读取结果中的 1 起始位置。
- `total`：本次读取到的目录条目总数。
- 其余字段原样保留上游 `list_conversions` 返回的条目内容，适配器不猜测或改写字段名。
- 地址格式错误抛出 `OBJECT_INVALID_REF`；位置超出目录范围抛出 `OBJECT_NOT_FOUND`；上游工具报错抛出 `OBJECT_API_ERROR`；响应无法解析或找不到条目数组时抛出 `OBJECT_INVALID_RESPONSE`。

## 上游工具及中间转换

本适配器只绑定一个上游工具：

| 上游工具 | 作用 | 适配器内转换 |
| --- | --- | --- |
| `list_conversions` | 返回全部转换 id、文件类型、选项和价格 | 从 `structuredContent` 或文本 JSON 中提取数组；搜索时对每条定义做关键词匹配；读取时按 1 起始位置取指定条目 |

中间转换说明：

- 上游文档只说明 `list_conversions` 返回“每个转换 id、文件类型、选项和价格”，未提供精确字段 Schema。
- 适配器优先读取 MCP 结果的 `structuredContent`；没有时尝试解析文本内容中的 JSON。
- 目录数组依次从顶层数组或 `conversions`、`items`、`data`、`result`、`results` 字段中查找。找不到数组或条目不是对象时直接报错，不返回空壳数据。
- `conversion=<n>` 是适配器自定义地址，不是上游转换 id。上游转换 id 仍保留在条目内容中；如果需要用上游 id 调用转换，由 Agent 从条目内容中读取。
- 该位置地址依赖上游目录的返回顺序。若上游调整目录顺序，同一位置可能指向不同转换；因此读取结果始终重新获取目录并返回原始定义，调用方不应把位置长期当作转换 id 使用。

## 部署

`gateway.yaml` 已使用远端 Streamable HTTP 方式启动，无需本地安装 npm 包：

```yaml
search:
  sources:
    filexflow_list_conversions:
      type: mcp
      adapter_only: true
      tool: list_conversions
      transport:
        type: http
        url: https://filexflow.com/mcp/
      timeout_ms: 30000
extensions:
  filexflow-file-converter-7d82347a:
    mcp_sources:
      - filexflow_list_conversions
```

注意：`https://filexflow.com/mcp/` 的末尾斜杠是上游文档明确要求的。当前绑定没有配置额外请求头。

## 凭据要求

- `list_conversions` 属于目录查询；材料说明免费转换、每次付费工具都有免费次数，并给出无需账号即可进行 12 次经典转换的说明，但未说明目录查询需要登录。因此默认按无需凭据配置。
- 上传文件或执行付费转换可能需要 FilexFlow API key 或 `fxp_` agent pass；本适配器不调用这些操作，也不需要这些凭据。
- 本文不包含任何实际凭据。如果部署环境希望统一携带可选的 FilexFlow 密钥，应在网关环境变量中提供 `FILEXFLOW_API_KEY`，并按网关支持的 `env:NAME` 形式增加 `Authorization` 请求头；当前默认配置不强制该变量。

## 未实测情况

- 本次交付没有实际连接 `https://filexflow.com/mcp/`，也没有真实调用 `list_conversions`。
- 上游 `list_conversions` 的精确返回结构尚未实测。代码兼容 `structuredContent` 和文本 JSON 中的多种数组位置，但不保证覆盖未公开的封装格式；如果上游实际返回纯文本目录而非 JSON，会以 `OBJECT_INVALID_RESPONSE` 失败。
- 目录条目是否稳定排序、条目总数是否始终为 34、条目中价格与选项字段的准确名称均未实测。位置地址 `conversion=<n>` 的可解析性依赖于每次都能读取到至少 `n` 条转换定义。
- 搜索匹配基于条目的原始 JSON 文本，可能匹配到字段名、英文描述或内部标识中的词；排序为上游目录顺序，未实现相关度排序。
- `get_conversion_result` 的返回字段虽可从上游本地桥接代码看到部分线索，但本适配器未调用该工具，也未验证任何真实 `job_ref`，因此没有声明任务结果对象。
