# imzala.net 土耳其判例与立法适配器

适配器 ID：`imzala-net-hukuk-ve-mevzuat-c2a9c6cb`

平台身份是上游 MCP 服务 `net.imzala/ictihat`（端点 `https://mcp.imzala.net/mcp`）。适配器身份是上面的 ASG adapterId，两者相互独立。本适配器只提供两项业务能力：一次搜索返回可寻址候选，一次对象读取返回指定的判例或法律。

## 业务输入

### 搜索

搜索入口为 `engine.runtime.search(query, options, ctx)`，`engine.id` 为 `gateway.search:imzala-hukuk`。

- `query`：必填的土耳其语检索词、案号、法律编号或简短主题。
- `options.recallLimit`：可选，候选数量上限，默认 20。
- 搜索会并行读取上游判例检索和立法检索，合并为单行候选。上游其中一个检索失败时保留另一个检索的结果；两者都失败才返回错误。

返回：

```json
{
  "ok": true,
  "latencyMs": 12,
  "results": [
    {"ref": "imzala-net-hukuk-ve-mevzuat-c2a9c6cb@citation=2023/1532|2024/250", "text": "单行候选说明"},
    {"ref": "imzala-net-hukuk-ve-mevzuat-c2a9c6cb@law=4721", "text": "单行候选说明"}
  ]
}
```

失败返回 `{ok:false, latencyMs, error:{kind:"api", message:"失败原因"}}`。

### 对象读取

`resolve(address, {signal, version}, ctx)` 接受两种业务地址。

#### citation

- `imzala-net-hukuk-ve-mevzuat-c2a9c6cb@citation=<esas>|<karar>`
- `imzala-net-hukuk-ve-mevzuat-c2a9c6cb@citation=doc:<documentId>`

`esas` 是案号，`karar` 是决定号。文档给出的可用示例为 `citation=2023/1532|2024/250`。`doc:` 形式用于已经持有上游 `documentId` 的冷启动读取，也用于搜索命中只返回 `documentId` 的情况。

`citation` 对象的 `data` 是上游判例读取结果。若案号/决定号核验成功但核验响应没有给出 `documentId`，则 `data` 为核验记录本身，不伪造后续读取。

#### law

- `imzala-net-hukuk-ve-mevzuat-c2a9c6cb@law=<法律编号>`
- `imzala-net-hukuk-ve-mevzuat-c2a9c6cb@law=<法律编号>/<条文>`

示例：`law=4721/1`、`law=6098`。条文可以包含空格等字符，此时在地址中做百分号编码，例如 `law=4721/Ge%C3%A7ici%202`。不传条文时读取整部法律的目录或分页文本；传条文时读取指定条文。`data` 为上游立法读取结果。

读取失败时，适配器抛出带 `code` 的错误：地址格式问题为 `OBJECT_INVALID_REF`，未找到为 `OBJECT_NOT_FOUND`，认证问题为 `OBJECT_AUTH_REQUIRED`。对象不返回 `links`，不预取其他对象或后续页。

## 上游工具与中间转换

| 业务能力 | 上游工具 | 转换 |
|---|---|---|
| 搜索判例 | `ictihat_ara` | 以 `{sorgu: query}` 调用；从命中中提取案号/决定号、决定引用文本或 `documentId`，生成 `citation=...` 引用和单行文本。 |
| 搜索立法 | `mevzuat_ara` | 以 `{sorgu: query}` 调用；从命中的法律编号字段或标题中的“N sayılı”提取编号，生成 `law=<编号>` 引用。 |
| 读取 citation（案号形式） | `kunye_dogrula`、`karar_getir` | 先用 `{esas, karar}` 核验；核验成功且返回 `documentId` 时再用 `{documentId}` 读取决定。调用者不需要先取内部 ID。 |
| 读取 citation（doc 形式） | `karar_getir` | 直接用 `{documentId}` 读取。 |
| 读取 law | `mevzuat_getir` | 用 `{kanun: 编号}`，有条文时增加 `{madde: 解码后的条文}`。 |

所有上游访问都只通过 `ctx.mcp.call`。适配器未直接访问网络，也未引入任何依赖。对象数据结构以上游真实响应为准，适配器只做必要解析和校验，不把上游 `isError` 当成业务对象。

## 部署

1. 将 `asg-extension.json`、`index.mjs`，以及 `gateway.yaml` 中 `search.sources` 与 `extensions` 片段合并到网关配置；`extensions` 的键必须保持为 `imzala-net-hukuk-ve-mevzuat-c2a9c6cb`。
2. 网关为每个原生工具分别绑定一个 `adapter_only` MCP 源，全部指向同一个远端 Streamable HTTP 端点。
3. 配置环境变量 `IMZALA_ANAHTAR`。`gateway.yaml` 按 `Authorization: "env:IMZALA_ANAHTAR"` 注入该环境变量，因此变量值必须包含完整的 `Bearer ` 前缀，即 `Bearer imz_...`，而不是只放 `imz_...`。不要把真实值写入仓库或本文件。

## 凭据要求

上游 `https://mcp.imzala.net/mcp` 需要 imzala.net 账户。每个新账户有 14 天试用，服务本身收费。

- 浏览器 OAuth 2.1（邮箱验证码、PKCE）可用于支持 OAuth 的 MCP 客户端。
- 本适配器的网关配置使用静态 HTTP 头和 `env:` 占位，因此部署时使用个人 API 密钥：登录 `https://mcp.imzala.net/anahtar` 创建以 `imz_` 开头的密钥，然后按上一节设置 `IMZALA_ANAHTAR` 为完整的 Bearer 头值。
- 未提供、也未写入任何实际凭据。未登录或密钥无效时，上游返回认证错误，适配器映射为 `OBJECT_AUTH_REQUIRED`（读取）或搜索失败消息。

## 未实测情况

本次交付没有可用的 imzala.net 凭据，未对真实上游执行在线验证，JSON 示例中的决定地址来自上游 README 给出的连接检查案例，不代表已在本环境实测成功。以下内容依据所给 README、工具说明和技能文档实现，仍需在真实账户下确认：

- 搜索参数名采用 `sorgu`；立法读取参数名采用 `kanun` 与 `madde`，这些名称由文档中的工具语义和同仓库参数风格推断。
- 不同上游工具的命中字段可能使用 `esas`/`karar`、`esasNo`/`kararNo` 或仅 `documentId`；适配器对常见字段和引用文本做了兼容，但未验证全部响应形状。
- `kunye_dogrula` 的响应是否始终包含可用的 `documentId` 未实测。若不含，按说明返回核验记录，而不猜测决定 ID。
- `law=6098` 这类整部法律读取可能返回目录或分页内容，具体分页字段取决于上游实际响应。
- 上游可能返回配额、并发限制或“imzala.net bildirimi”等提示；适配器会把 `isError` 转为显式错误，不吞掉错误，也不会在失败时生成假引用。
