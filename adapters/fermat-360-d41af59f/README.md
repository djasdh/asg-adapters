# Fermat 360 适配器（fermat-360-d41af59f）

## 上游

- 平台：Fermat 360，面向荷兰律所的法律检索与问答服务。
- 注册表标识：`nl.fermat360/fermat-360`，版本 `1.0.1`。
- 仓库：`Kuifje23/fermat360-mcp`，材料所附修订为 `2aa347aa812bb6b5a441b63ed4522fb0dd7b3e7f`。
- MCP 地址：`https://fermat360.nl/mcp`（Streamable HTTP）。
- 文档：`https://fermat360.nl/mcp-koppeling`。服务为托管服务，仓库本身不包含服务端实现。

## 提供的对象与能力

- `answer`：一条 Fermat 360 法律回答，以 `fermat-360-d41af59f@answer=<gesprek_id>` 引用。`resolve` 直接调用上游 `haal_antwoord` 回取答案，不依赖之前的查询、工具列表或会话状态。
- `gateway.search:fermat-360-d41af59f`：向 `vraag_fermat` 提交一个荷兰法律问题，并返回一条可解析的 `answer` 引用及回答摘要。查询省略 `niveau`，使用上游默认的 Basis。
- 快照、列表之外的引文和法源当前随回答内嵌，不单独声明为 `citation` 或 `law` 对象：所给材料没有提供可按引文编号、ECLI 或法条标识独立回取这些数据的 MCP 工具或字段映射。

## 调用映射

| 网关源 | 上游工具 | 用途 |
| --- | --- | --- |
| `fermat360_vraag_fermat` | `vraag_fermat` | 搜索时提出问题，参数为 `{ "vraag": "<问题>" }` |
| `fermat360_haal_antwoord` | `haal_antwoord` | 按 `gesprek_id` 回取或轮询答案，参数为 `{ "gesprek_id": "<id>" }` |

回答仍在生成时，`resolve` 和搜索会抛出或返回 `OBJECT_PENDING` 对应的错误；上游认证失败时返回 `OBJECT_AUTH_REQUIRED`。搜索结果为单条回答，不伪造多条结果或额外分页。

## 部署

1. 在网关中加载本扩展；清单 ID 为 `fermat-360-d41af59f`，`gateway.yaml` 中的扩展键为 `fermat_360_d41af59f`。
2. 两个原生工具各自绑定独立源实例，均指向 `https://fermat360.nl/mcp`。
3. 设置环境变量 `FERMAT360_AUTHORIZATION`，值为完整的 `Authorization` 请求头内容，通常形如 `Bearer <access_token>`。不要将实际令牌写入仓库或 YAML。
4. `vraag_fermat` 超时设为 65 秒，`haal_antwoord` 为 30 秒；较慢的问题可能需要在答案生成后再次读取引用。

## 凭据要求

Fermat 360 使用 OAuth 2.1 与 PKCE，通过 Client ID Metadata Document 识别客户端，不使用 API Key。用户需要有效的 Fermat 360 账号并完成授权；连接器不包含在免费试用范围内，服务为付费订阅。适配器本身不实现 OAuth 登录或刷新流程，部署环境必须提供有效且未过期的访问令牌。无凭据或令牌失效时，上游调用会失败并映射为 `OBJECT_AUTH_REQUIRED`。

## 未实测与限制

- 因没有可用的 Fermat 360 账号及 OAuth 访问令牌，本适配器未对线上服务发起真实调用，搜索、回取、超时和额度扣减均未实测。
- 公开材料只给出了工具名称与用途，未附完整输入、输出 JSON Schema。实现按材料中的 `vraag_fermat`、`haal_antwoord`、`gesprek_id`、`vraag` 及默认 Basis 行为编写，并对结构化内容、纯文本内容及常见答案字段做了兼容解析；若上游实际参数名或状态枚举不同，应以真实 Schema 校准。
- `vraag_fermat` 是唯一可产生回答的入口，因此承载了“搜索”能力。它可能耗时较长、消耗每月额度并在上游留下聊天历史；`extra` 档位单次消耗更多额度，本适配器不会主动选择该档位。
- 回答是法律研究辅助信息，不构成法律意见；重要结论仍需由合格律师复核。
