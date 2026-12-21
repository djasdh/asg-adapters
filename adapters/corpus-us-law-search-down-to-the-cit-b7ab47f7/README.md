# Corpus 美国法律检索适配器

## 上游与地址

- 上游：Corpus（`io.github.teakesdev/corpus`），文档说明其覆盖美国联邦、州及市县级法律条文检索，检索结果带官方引注。
- 上游 npm 桥接包：`@corpuslaw/mcp-server@0.1.1`（本适配器未使用本地桥接，直接连接托管 MCP）。
- 托管 MCP 地址：`https://corpuslaw.us/api/mcp`，传输方式为 Streamable HTTP。
- 本适配器仅绑定原生工具 `law.search`，只读，不调用任何写操作。

## 提供的对象与能力

- 搜索：查询 Corups 法律检索，返回带官方引注的结果。每条结果的 `ref` 可直接作为 `law` 对象寻址。
- 对象 `law`：引用格式为 `corpus-us-law-search-down-to-the-cit-b7ab47f7@law=<URL 编码后的官方引注>`。解析时用该引注再次调用 `law.search`，在返回结果中精确匹配引注，只返回引注、标题和摘要，不伪造条文内容。
- `citation` 已作为 `law` 对象的引注字段体现，未另设重复对象。
- 未提供 `form`、`filing` 及 `formation.*` 能力：材料没有给出这些工具的入参、出参 Schema，且下单、付款、提交等属于写入或需人工授权流程，不适合只读冷启动适配。
- 未调用 `law.get_node`：材料只给出工具名，没有给出节点 ID 格式及入参 Schema，因此不猜测参数名；对象解析通过引注检索完成，返回的是检索摘要而非节点全文。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 扩展目录，并在网关中加载。
2. `gateway.yaml` 在 `search.sources` 下声明唯一数据源 `corpus_law_search_us`，并在 `extensions` 中挂到本适配器。
3. 确认网关能够访问 `https://corpuslaw.us/api/mcp`，且运行环境支持 `ctx.mcp.call` 与 `fetch`/Streamable HTTP。
4. 不需要启动本地 MCP 进程，不需要安装额外依赖。

## 凭据与配额

- 匿名即可调用：文档说明匿名访问每月约 250 次检索（按 IP），因此默认绑定不发送 `Authorization`，满足无凭据冷启动。
- 可选 API Key：文档说明可在 `https://corpuslaw.us/settings` 免费获取，并以 `Authorization: Bearer <key>` 发送，用于提高配额与速率。当前 `gateway.yaml` 未绑定该请求头，避免缺少环境变量时阻断匿名访问；如需启用，可在数据源下增加 `headers`，值仅使用 `env:CORPUS_API_KEY` 占位，并在运行环境中设置该变量。不要在配置或文档中写入真实密钥。

## 未实测与限制

- 本交付未在联网环境中实际调用上游，因此未验证当前网络可达性、匿名配额余量及 `law.search` 的实际返回结构。
- 解析逻辑支持 `structuredContent` 或文本 JSON 中的 `results`、`items`、`hits`、`matches`、`provisions`、`laws`、`documents`、`nodes`、`data` 数组，并兼容常见的引注、标题、摘要字段名；若上游返回纯自然语言文本而非可识别结构，搜索会明确报错，不会把文本或错误包装成法律条文。
- 示例引注 `42 U.S.C. § 1983` 是格式示例，本次未实测其在 Corpus 索引中的命中情况及返回引注的标点格式；精确匹配按空白归一化和小写比较，标点差异可能导致 `OBJECT_NOT_FOUND`。
- 未处理上游分页：`law.search` 的分页参数与游标未见于材料；搜索仅对上游单次返回的结果去重，并按调用方 `recallLimit` 截取前 N 条。解析对象的引注检索同样只检查单次返回的结果。
- 搜索只传 `query`，未暴露 `jurisdiction` 参数；材料未给出该工具完整的入参 Schema。需要限定辖区时可在查询词中写明州、城市或辖区名称。
- 错误处理：无查询词、上游请求失败、上游返回 `isError` 或结果中没有可识别引注时，搜索返回 `{ok:false}` 并说明原因；对象地址格式错误抛 `OBJECT_INVALID_REF`，未匹配到引注抛 `OBJECT_NOT_FOUND`。
