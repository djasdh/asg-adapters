# Lintelly HR Deutschland ASG 适配器

适配器 ID：`lintelly-hr-deutschland-2aeef4f3`。本适配器把上游 Lintelly HR Deutschland 的劳动合同条款和法律数值读取、搜索能力映射为 ASG 对象与搜索入口。两者身份分开：平台侧使用本适配器 ID，上游标识为 `com.lintelly/hr-deutschland`。

## 上游

- 名称：Lintelly HR Deutschland
- 仓库：https://github.com/Lintelly/lintelly-hr-deutschland
- npm 包：`@lintelly/hr-deutschland@0.3.4`，包内命令 `lintelly-hr-deutschland`
- 远端 MCP 地址：`https://hr.lintelly.com/mcp`（Streamable HTTP）
- 能力范围：德国劳动法，面向小企业；上游说明声明无需登录、只读、不存储输入。
- 通用提示：内容为一般信息，不构成个案法律咨询。

## 对象与地址

| 对象 | 含义 | 上游工具 | 地址格式 |
| --- | --- | --- | --- |
| `contract` | 劳动合同条款模板（Vertragsbaustein） | `vertragsbaustein` | `lintelly-hr-deutschland-2aeef4f3@contract=<id>` |
| `law` | 劳动法法律数值或规则（Rechtswert） | `rechtswert` | `lintelly-hr-deutschland-2aeef4f3@law=<id>` |

示例地址：

- `lintelly-hr-deutschland-2aeef4f3@contract=urlaub`
- `lintelly-hr-deutschland-2aeef4f3@law=mindestlohn`

地址中的 `<id>` 会进行 URL 编码/解码后传给上游。对象数据保留上游返回的原始字段，例如 `ergebnis`、`rechenweg`、`quellen`、`fallen`、`naechster_schritt`、`hinweis`、`stand`、`herausgeber`。适配器不生成指向未识别对象的链接。

未声明 `company` 对象：上游文档只列出按场景参数计算的工具，没有可按稳定 ID 单独读取的公司记录；没有把一次性计算结果伪装成公司对象。

## 搜索

`provides` 包含 `search`，搜索入口 ID 为 `gateway.search:lintelly-hr-deutschland-2aeef4f3`。搜索会并行调用：

- `vertragsbausteine_suchen`，结果映射为 `contract` 引用；
- `rechtswerte_suchen`，结果映射为 `law` 引用。

仅返回能从上游结果中取得 ID 与文本的条目；结果文本压缩为单行。单个搜索工具失败或返回结构无法识别时，只要另一个工具仍能给出结果，搜索仍返回可用引用；全部失败时返回 `{ok:false,error:{kind:"api",message:"..."}}`。不调用任何写操作。

## 部署

`gateway.yaml` 已按原生工具分别绑定四个只读 MCP 源，远端指向 `https://hr.lintelly.com/mcp`，超时 30 秒。所有源均设置 `adapter_only: true`，仅由适配器使用。

如需改用本地 stdio，可将传输改为：

```yaml
transport:
  type: stdio
  command: npx
  args: ["-y", "@lintelly/hr-deutschland@0.4.0"]
```

注意：上面只是格式示例，实际部署应与已发布版本一致；材料中的版本为 `0.3.4`，对应参数应为 `["-y", "@lintelly/hr-deutschland@0.3.4"]`。上游包要求 Node.js 22 及以上。部署时还需确保适配器的 `index.mjs` 与扩展声明被 ASG 加载。

## 凭据要求

上游声明无需登录、无需账号、无需 API 密钥；本适配器不读取也不保存任何凭据。`gateway.yaml` 中没有认证头或密钥占位符。若未来上游变更认证要求，应在 ASG 环境中配置密钥并以 `env:NAME` 形式提供，不得写入仓库。

## 未实测情况

本适配器未联网执行，也未在真实 ASG 网关上联调：

- 节选材料给出了工具名称和能力说明，但没有给出 `vertragsbaustein`、`rechtswert`、`vertragsbausteine_suchen`、`rechtswerte_suchen` 的完整输入 Schema。实现因此对入参名做了只读兼容探测：读取优先尝试 `schluessel`，再尝试 `id`/`key`；搜索优先尝试 `suchbegriff`，再尝试 `suche`/`query`/`begriff`。仅在错误文本呈现参数/输入错误特征时才换下一个候选。
- 搜索结果列表结构未在材料中给出。实现会识别顶层或嵌套的常见列表字段，但若上游实际只返回纯文本而没有结构化列表，搜索会明确返回失败，不会伪造条目。
- 示例地址中的 `contract=urlaub` 与 `law=mindestlohn` 取自文档主题词，格式可由适配器解析；对应上游键是否实际存在未经验证。实际使用前应先以搜索确认可用 ID。
- 远端接口的可用性、限流、响应字段与超时表现均未实测。若上游返回对象不存在，适配器在可识别“未找到/未知”等错误文本时抛出 `OBJECT_NOT_FOUND`；其他上游失败抛出 `OBJECT_UPSTREAM_ERROR`；非法地址抛出 `OBJECT_INVALID_REF`。
- 所有工具均为只读调用，未调用上游的提醒或写操作工具；即使上游提供 `frist_merken` 等能力，本适配器也不使用。
