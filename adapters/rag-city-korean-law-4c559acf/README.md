# RAG City Korean Law 适配器

- 适配器 ID：`rag-city-korean-law-4c559acf`
- 上游：RAG City Korean Law（MCP，registry `io.github.prsky99/rag-city-korean-law`）
- 上游仓库：https://github.com/prsky99/rag-city-korean-law
- 上游地址：`https://document-garden-heath-month.trycloudflare.com/mcp`（Streamable HTTP）
- 数据来源：韩国法制处公开法令数据（law.go.kr），上游说明为每周/每日刷新；上游限流约每分钟 60 次/客户端。内容不构成法律意见。

## 对象与引用

- `law`：法令条目（法律、施行令、施行规则），以法令名称为业务主键。
  - 示例：`rag-city-korean-law-4c559acf@law=민법`
  - 解析时调用 `search_korean_law`，仅接受规范化名称完全匹配的结果。
- `article`：具体现行条文，包含条文原文与施行日期。
  - 示例：`rag-city-korean-law-4c559acf@article=근로기준법/제60조`
  - 条文号支持 `60`、`60조`、`제60조`、`제60조의2`、`60-2` 等写法，适配器会规范化为 `제N조[의M]`。
  - 解析时直接调用 `get_korean_law_article`，不依赖先前的搜索或会话。

## 搜索

提供网关搜索 `gateway.search:rag-city-korean-law-4c559acf`。查询词传给 `search_korean_law`，结果映射为 `law` 引用。搜索只返回法令级条目，不把条文伪装成搜索结果。

## 部署

将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展目录并加载网关片段。网关为两个原生工具分别绑定实例：

- `rag_city_korean_law_4c559acf_search` → `search_korean_law`
- `rag_city_korean_law_4c559acf_article` → `get_korean_law_article`

当前上游地址无需认证；`gateway.yaml` 未配置请求头。若上游后续要求认证，只能在 `transport.headers` 中使用 `env:变量名` 占位，不要把实际密钥写入配置或仓库。

`trycloudflare.com` 地址可能是临时隧道；如上游更换地址，需要同步修改 `gateway.yaml` 中两处 `url`。

## 未实测与假设

- 本环境未联网实测该 MCP 端点，以上仅依据给定 registry 元数据、README 与工具名称/描述实现。
- 给定材料没有提供四个工具的参数与响应 JSON Schema。适配器按最可能的公开接口调用：搜索使用 `query`（参数校验失败时回退 `keyword`）；条文读取使用 `law_name` + `article_number`（参数校验失败时回退 `law_name` + `article`）。响应优先读取 `structuredContent`，其次解析文本中的 JSON；法令列表兼容 `results`、`laws`、`items` 等常见数组键。
- 未使用 `korean_law_relations` 与 `define_korean_legal_term`，因为材料没有给出足以安全构造参数和引用的响应结构。
- 如果实际端点的参数名、返回结构或认证策略不同，需要按真实 Schema 调整调用参数、解析逻辑与网关请求头。
