# lebanese-legislation-dc3e06ea

黎巴嫩立法上游 MCP 的 ASG 单源适配器。只提供三类业务对象读取与一个搜索能力：法律 `law`、条文 `article`、官方公报期号 `issue`。所有读取都通过 `ctx.mcp.call` 只读访问上游，不依赖之前的搜索、工具列表或会话。

## 业务输入与输出

### 搜索

- 能力：`gateway.search:lebanese-legislation`
- 输入：`query` 关键词或引证；`options.recallLimit` 作为期望候选数，适配器会限制到 1–50，未提供时默认 10。
- 输出：`{ ok, latencyMs, results }`，每条结果包含：
  - `ref`：可直接传给对象读取的引用，如 `lebanese-legislation-dc3e06ea@law=1`
  - `text`：单行标题、摘要、日期等实际返回内容
- 错误：返回 `{ ok:false, latencyMs, error:{ kind:'api', message } }`。

### 读取对象

- `law=<id>`：调用上游 `get_law`，参数 `{ id }`，返回 `{ type:'law', data }`。
- `issue=<id>`：调用上游 `get_gazette_issue`，参数 `{ id }`，返回 `{ type:'issue', data }`。
- `article=<lawId>/<number>`：把地址拆成法律 ID 与条文编号，调用上游 `get_article`，参数 `{ law_id, article_number }`，返回 `{ type:'article', data, links:{ law:{ ref:'…@law=<lawId>' } } }`。`number` 支持 URL 编码；调用者不需要先取内部法律 ID 或构造上游参数。

引用格式示例：

- `lebanese-legislation-dc3e06ea@law=1`
- `lebanese-legislation-dc3e06ea@article=1/1`
- `lebanese-legislation-dc3e06ea@issue=1`

## 上游工具与中间转换

| 业务能力 | 上游工具 | 必要转换 |
| --- | --- | --- |
| 搜索 | `search` | 传入 `query` 与 `limit`；从 `structuredContent` 或文本 JSON 中解析结果，兼容数组、`results`/`items`/`hits` 以及按 `laws`/`articles`/`issues` 分组的结构；把法律、条文、公报结果分别转换为可解析的 `law`、`article`、`issue` 引用。 |
| 读取法律 | `get_law` | 校验 `<id>` 为正整数并转为数字。 |
| 读取条文 | `get_article` | 从 `article=<lawId>/<number>` 拆出 `law_id` 与 `article_number`，对编号做 URL 解码；返回时补上所属法律的 `links.law`。 |
| 读取公报期号 | `get_gazette_issue` | 校验 `<id>` 为正整数并转为数字。 |

解析规则：优先使用 `structuredContent`；否则读取第一个文本内容块并按 JSON 解析。上游工具返回 `isError` 时，认证类错误映射为 `OBJECT_AUTH_REQUIRED`，不存在类错误映射为 `OBJECT_NOT_FOUND`，其余映射为 `OBJECT_UPSTREAM`；地址格式错误映射为 `OBJECT_INVALID_REF`。

搜索只返回候选引用，不预取候选对象。条文读取只返回条文本身，并通过 `links.law` 指向所属法律；后续是否读取法律由调用方决定。关联对象、跨对象组合、筛选和分析由调用方完成。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 与 `README.md` 放入扩展包。
2. 在网关配置中合并 `gateway.yaml` 的 `search.sources` 与 `extensions` 片段，扩展键保持为 `lebanese-legislation-dc3e06ea`。
3. 上游为公开远程 Streamable HTTP MCP：`https://lebaneselegislation.com/mcp`。网关需允许适配器进程访问该地址。
4. 四个原生工具分别绑定为独立的 `adapter_only` 源，均放入该扩展的 `mcp_sources`。

## 凭据要求

本适配器不向调用者索取凭据，也不需要配置上游认证头。上游公开的精确检索与引证检索无需密钥；适配器不启用语义检索，也不使用任何需要 `GEMINI_API_KEY` 的上游功能。

## 未实测情况

本次交付未在真实 ASG 网关或联网环境中调用上游进行端到端实测，因此：

- 示例引用 `law=1`、`article=1/1`、`issue=1` 按上游 ID 为正整数且从 1 开始编号的常见情况选取，未逐一在线核验具体记录是否存在；若上游实际编号不同，应替换为可读取的真实 ID。
- 上游工具名与参数名按仓库 MCP 实现与公开 REST 路由的对应关系编写；若上游版本调整了 `search`、`get_law`、`get_article`、`get_gazette_issue` 的名称或参数，需要在 `gateway.yaml` 与 `index.mjs` 中同步核对。
- 搜索结果解析兼容常见分组与扁平结构，但未对上游每种真实返回形状做在线样本验证；如遇到未覆盖的包装字段，应在 `groups`/`candidate` 中补充。
- 未验证网关对 `OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED` 等自定义错误码的具体展示方式。
