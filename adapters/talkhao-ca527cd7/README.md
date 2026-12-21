# Talkhao 中文词语适配器

## 适配器身份

- `adapterId`：`talkhao-ca527cd7`
- 对外业务对象类型：`audio`
- 搜索能力：`gateway.search:talkhao-ca527cd7`
- 上游：`https://talkhao.ai/mcp`，Streamable HTTP MCP 服务
- 使用的上游工具：`look_up_word`
- 访问性质：只读；不调用 `save_words`

## 业务能力

### 1. 查询一个中文词语卡片（对象 `audio`）

该对象表示 Talkhao 对一个中文词语的查询结果，材料中说明其内容包括拼音、释义、HSK 等级和笔画信息，并可用于继续访问 Talkhao 上的发音页面。

业务输入不是内部 ID，而是词语查询文本，可以是：

- 汉字词语，例如 `你好`、`意见`
- 拼音
- 英文或其他语言释义

地址格式：

```text
talkhao-ca527cd7@audio=<中文词语、拼音或释义>
```

示例：

```text
talkhao-ca527cd7@audio=你好
talkhao-ca527cd7@audio=意见
```

地址中的查询文本会先做 URI 解码和去空白处理。地址格式错误会返回 `OBJECT_INVALID_REF`。

成功读取时返回：

```js
{
  type: "audio",
  data: {
    query: "意见",
    result: /* look_up_word 的原始结构化结果或文本结果 */
  }
}
```

这里不伪造词语字段。`result` 保留上游返回内容：如果上游提供 `structuredContent`，直接放在其中；否则保留 MCP `content` 中的文本。对象读取失败时抛出带 `OBJECT_UNAVAILABLE` 的错误。

### 2. 搜索候选词语

搜索入口调用同一个 `look_up_word` 工具，把查询文本作为唯一输入，成功时返回一条可直接寻址的候选：

```js
{
  ok: true,
  latencyMs: 12,
  results: [
    {
      ref: "talkhao-ca527cd7@audio=<编码后的查询>",
      text: "上游返回内容的单行文本"
    }
  ]
}
```

`text` 会把换行压缩为空格，避免网关把一条上游结果拆成多个候选。搜索失败、空查询或上游错误返回：

```js
{
  ok: false,
  latencyMs: 12,
  error: {
    kind: "api",
    message: "失败原因"
  }
}
```

搜索能力声明为 `requiresQuery: true`，示例查询包括 `意见`、`feedback 用中文怎么说`、`pinyin yi jian`。

## 上游工具与中间转换

材料明确给出了以下上游工具：

- `look_up_word`：无需账号，按汉字、拼音或释义查询中文词语，返回拼音、释义、HSK 等级与笔画信息。
- `stroke_data`：无需账号，返回词语卡片中汉字的笔顺。
- `hsk_words`：无需账号，列出某个 HSK 等级、HSK 3.0 或主题下的词语。
- `my_progress`：需要 Talkhao 账号，读取 HSK 学习进度。
- `save_words`：需要 Talkhao 账号，保存词语到复习列表，属于写入操作，本适配器不调用。

本包只实现与 `audio` 对象和搜索直接对应的 `look_up_word` 读取能力。没有把 `stroke_data`、`hsk_words`、`my_progress` 逐个照搬为业务对象，因为材料没有给出它们的完整 Schema，也没有足够证据确定其返回结构和分页方式；`save_words` 不属于只读能力。

`index.mjs` 中的转换：

1. 搜索输入或对象地址转换为查询文本。
2. 调用 `ctx.mcp.call("look_up_word", { query })`。
3. 若 MCP 响应 `isError` 为真，读取错误文本并失败。
4. 优先取 `structuredContent`；为空对象时回退到 `content[].text`。
5. 对象地址使用编码后的查询文本生成稳定 `ref`，搜索和对象读取因此可冷启动，不依赖之前的搜索、工具列表或会话。

## 已知限制与未实测说明

材料只给出了工具名称和功能说明，没有附带上游 MCP 工具的 JSON Schema。因此 `look_up_word` 的输入参数名 `query` 是依据其“按汉字、拼音或释义查询”的业务语义采用的统一查询字段，而不是从实际 Schema 中确认的字段名。若线上工具的 Schema 使用其他参数名，只需修改 `index.mjs` 中 `lookup` 的单处调用参数映射。

以下内容均未实测：

- 未实际向 `https://talkhao.ai/mcp` 完成 MCP 初始化、工具调用或结果校验。
- 未确认 `look_up_word` 在线是否返回 `structuredContent`、文本内容、单条结果或多条候选。
- 未确认示例地址在线是否都能命中；示例只展示地址格式和业务输入类型。
- 未实现笔顺读取、HSK 列表分页、学习进度和保存复习词，原因是材料缺少对应 Schema 或该能力需要账号/写入权限。

## 部署与凭据

- 交付文件：`asg-extension.json`、`index.mjs`、`gateway.yaml`、`README.md`。
- 网关配置中，`gateway.yaml` 的扩展键严格为 `talkhao-ca527cd7`，并绑定私有源 `talkhao_ca527cd7_lookup`。
- 上游源使用远端 Streamable HTTP 传输，`adapter_only: true`，不需要安装 npm 包或本地进程。
- `look_up_word` 按材料说明不需要账号；本包不设置认证请求头，不保存任何实际凭据。
- 本包只发起只读调用，不调用 `save_words`，也不访问需要账号的 `my_progress`。
- 若后续网关或上游要求使用环境变量提供认证信息，应在部署层通过网关约定的 `env:` 占位符配置，不能写入本仓库文件。
