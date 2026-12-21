# tingdao-0221ec2f

TingDao 中文基督教讲道目录的只读搜索适配器。对外只提供“一次搜索返回候选摘要”的业务能力，不把上游工具逐个暴露为业务能力。

## 业务输入

- `query`：必填搜索关键词，例如 `恩典`、`饶恕`、`约翰福音 3:16`。空字符串直接返回参数错误。
- `options.recallLimit`：可选召回数量，默认 10，范围 1 到 50。
- `options.signal`：取消信号，尽量透传给 `ctx.mcp.call`。

## 业务输出

成功时返回：

```json
{
  "ok": true,
  "latencyMs": 12,
  "results": [
    { "text": "[讲道编号] 标题 · 讲员 · 经文 · 摘要" }
  ]
}
```

每条结果只占一行，已去除换行并截断到 1000 字符。上游未提供可确认的编号时，`text` 中不会出现编号前缀。

失败时返回：

```json
{
  "ok": false,
  "latencyMs": 12,
  "error": { "kind": "api", "message": "失败原因" }
}
```

## 上游工具与中间转换

- 上游工具：`search_sermons`，通过 `ctx.mcp.call('search_sermons', { query }, { signal })` 只读调用。
- 请求转换：对调用者查询做去空白与换行；只发送 `query` 参数，不自行编造分页、语言、排序等未在材料中给出的参数。
- 响应转换：优先读取 MCP 的 `structuredContent`；没有时解析第一个文本内容为 JSON；若文本不是 JSON 则视为普通文本。
- 候选列表定位：依次识别数组本身，或对象中的 `results`、`items`、`sermons`、`lessons`、`hits`、`records`、`data` 等字段。
- 摘要格式化：尝试读取 `title/name/lessonTitle/sermonTitle/subject`、`speaker/preacher/teacher/pastor/author`、`scripture/scriptureRef/scriptureReference/bibleReference/passage`、`snippet/summary/description/excerpt/quote/content`，以及编号字段，用 ` · ` 拼成单行文本。
- 错误处理：上游 `isError`、空响应、解析失败或调用异常均返回 `{ ok:false, error:{ kind:'api', message } }`，不把错误文本当作讲道对象。

## 对象与引用说明

本扩展包当前不声明任何对象，也不在搜索结果中生成 `ref`。原因是所给材料只包含工具名列表，没有 `get_lesson_detail`、`get_lesson_transcript` 等读取工具的输入 Schema、对象编号格式或可实际读取的示例；在这些信息缺失时声明对象、编造编号或生成无法解析的引用会违反契约。因此只交付能够以关键词搜索表达的能力。需要对象读取时，应在获得上游工具 Schema 和真实编号后再补充。

## 部署

`gateway.yaml` 为 `search.sources.tingdao_search_sermons` 绑定原生工具 `search_sermons`，使用远端 Streamable HTTP：

- 地址：`https://tingdao-sync.joshlabs.app/mcp`
- 传输：`type: http`
- 超时：30000 毫秒
- 扩展键：`tingdao-0221ec2f`
- `mcp_sources`：`[tingdao_search_sermons]`

将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 按平台扩展包目录部署即可。

## 凭据要求

材料中的公开配置未声明任何密钥或请求头，因此 `gateway.yaml` 未配置认证。若上游实际要求认证，应在网关的 `headers` 中使用 `env:NAME` 占位注入，不得把实际凭据写入源文件。

## 未实测情况

- 未对远端 `https://tingdao-sync.joshlabs.app/mcp` 发起实际调用，未验证端点当前可用性、网络访问策略或是否需要额外认证。
- 材料只给出工具名 `search_sermons`，未给出其输入 Schema；本实现假定关键词参数名为 `query`，该假定未经实测确认。
- 未验证 `search_sermons` 的实际返回字段；列表定位与文本格式化采用多种常见字段兼容，但不保证覆盖真实返回结构。
- 未验证 `options.signal` 是否能被当前网关的 `ctx.mcp.call` 第三参数接收；若不支持，则取消主要依赖网关超时。
- 未声明 `note`、`price`、`transcript` 或讲道详情对象，原因是缺少对应读取工具的 Schema 与真实示例；这些能力未实测、未提供。
