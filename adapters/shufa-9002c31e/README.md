# Shufa 中文词典适配器（shufa-9002c31e）

## 上游

- 服务：Shufa MCP，中文词典、普通话词汇、汉字笔顺与字帖服务。
- 仓库：<https://github.com/RomanPanshin/shufa-mcp>
- MCP 地址：<https://api.shufa.study/mcp>（Streamable HTTP）
- 固定版本：`1.0.0`，材料对应修订 `8bd344c2a2521e059a3a3d7d709903853ea94a9e`。
- 上游说明中全部工具均为只读；本适配器只调用查询类工具，不调用任何写操作。

## 对象与地址

| 类型 | 地址格式 | 上游工具 | 说明 |
| --- | --- | --- | --- |
| `word` | `shufa-9002c31e@word=学习` | `lookup_word` | 单个词典义项；地址值可为书写形式、拼音、注音或稳定键。 |
| `character` | `shufa-9002c31e@character=学` | `lookup_character` | 单个汉字的读音、相关词汇、笔顺和字帖链接。 |
| `dictionary` | `shufa-9002c31e@dictionary=学习` | `search_dictionary` | 词典检索集合，可加 `mode=standard\|contains\|pinyin\|zhuyin` 和 `offset`。 |
| `topic` | `shufa-9002c31e@topic=食物` | `search_vocabulary` | 主题词汇集合，可加 `curriculum`、`level` 和 `offset`。 |
| `exam` | `shufa-9002c31e@exam=hsk3&level=1` | `get_exam_vocabulary` | HSK 2.0、HSK 3.0 或 TOCFL 分级词汇集合，可加 `offset`。 |

- `dictionary`、`topic`、`exam` 的 `data.items` 均为 `{ref,text}` 数组，`ref` 指向 `word` 对象；翻页时使用顶层 `links.next` / `links.prev`。
- `word` 对象会按词语中的汉字给出 `character:<汉字>` 关联；`character` 对象会按上游返回的相关词汇给出 `word:<词形>` 关联。
- 集合分页大小：词典 20、主题词汇 12、考试词汇 20；偏移上限 6000。是否还有下一页按本页条数判断，可能在恰好整页时多给出一个可解析的空页。
- 地址中的参数值由适配器做 URL 编码；`ref` 可直接冷启动 `resolve`，不依赖搜索历史或会话。

## 搜索

- 引擎 ID：`gateway.search:shufa-9002c31e`。
- 调用上游 `search_dictionary` 的 `standard` 模式，返回单行文本和指向 `word` 对象的 `ref`。
- 示例查询：`学习`、`xuexi`、`to study`。
- 上游失败、空查询或解析失败时返回 `{ok:false,error:{kind:"api",message}}`。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入同一适配器目录。
2. 在网关配置中合并 `gateway.yaml` 的 `search.sources` 与 `extensions` 片段。
3. 五个 MCP 源均直接连接远端 HTTP 地址，使用网关的 Streamable HTTP 传输；超时设为 30 秒。
4. 源键名必须与 `index.mjs` 中 `SOURCE` 常量一致，`extensions` 键必须为适配器 ID `shufa-9002c31e`。

## 凭据要求

- 当前材料中的 Shufa 端点为公开服务，无需 API Key、Cookie 或 OAuth；`gateway.yaml` 未配置认证头，也未包含任何实际凭据。
- 若未来上游要求认证，应只在网关中通过 `env:变量名` 注入，不要把密钥写入仓库或本说明。
- 上游按 IP 限流：总体约 600 次/分钟，单客户端 180 次/分钟，主题搜索 60 次/分钟，字帖 PDF 10 次/分钟；本适配器未实现额外重试或缓存。

## 未实测与范围说明

- 本次交付未联网调用真实端点，未实测网络连通性、限流、上游最终参数校验及真实响应字段。
- 上游工具说明只给出查询语义，没有提供逐工具的输入/输出 Schema。实现按说明中的自然命名调用 `word`、`character`、`query`、`mode`、`topic`、`curriculum`、`level`、`exam`、`limit`、`offset`；若线上 Schema 使用其他字段名，需要按真实 Schema 调整 `index.mjs`。
- 响应同时兼容 MCP `structuredContent` 和文本中的 JSON；常见包装字段与列表字段会做解包，若实际响应结构不同，可能返回 `OBJECT_UNAVAILABLE` 或空集合。
- 未实现 `search_textbooks`、`get_textbook_vocabulary`、`generate_worksheet`、`create_practice_link`：材料未给出这些工具的可验证输入/输出结构，且字帖与练习链接会把输入词汇嵌入 URL，不适合作为稳定的独立对象暴露。
