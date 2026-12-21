# HowToRomania 适配器（howtoromania-524b02e8）

本适配器把 HowToRomania 托管 MCP 服务暴露为两类业务对象和一个搜索能力：

- `company`：按 CUI 读取公司登记信息。
- `law`：按法规 ID 读取现行法规的合并文本。
- 搜索：按罗马尼亚语法规名称或引文查找法规候选。

地址格式：

- `howtoromania-524b02e8@company=<cui>`
- `howtoromania-524b02e8@law=<act_id>`

上游服务为 Streamable HTTP，端点 `https://api.howtoromania.io/mcp`，需要 `Authorization: Bearer <key>`。本适配器不复制上游全部工具，只实现能由现有材料查证的读取与检索能力。

## 业务输入与输出

### company

输入是 `company=<cui>`。`<cui>` 为 2 到 10 位数字，可带 `RO` 前缀；适配器会去掉前缀后调用上游。示例：`howtoromania-524b02e8@company=14399840`。

输出为 `{type:"company", data}`，`data` 是 `lookup_company` 返回的原始结构化对象，包含上游给出的公司登记字段。适配器不猜测或改写字段名，也不把近似匹配当作指定公司；找不到对象时抛 `OBJECT_NOT_FOUND`。

### law

输入是 `law=<act_id>`。`<act_id>` 是数字法规 ID；材料给出的可用示例包括 `798`（Legea 31/1990）和 `171282`（Codul fiscal）。示例：`howtoromania-524b02e8@law=798`。

输出为 `{type:"law", data}`，`data` 是 `get_legal_act` 返回的原始结构化对象，通常包含该法规的现行合并文本。上游返回空对象或错误时抛错，不生成不可解析的法规引用。

### 搜索

搜索能力名称为 `howtoromania-524b02e8`，搜索 ID 为 `gateway.search:howtoromania-524b02e8`。输入是查询字符串，建议使用罗马尼亚语，例如 `Legea 31/1990`、`Codul fiscal`、`OUG 195/2002`；英文查询可能无法命中或只命中无关法规。

搜索返回若干单行候选，每条包含：

- `ref`：`howtoromania-524b02e8@law=<数字ID>`，仅在搜索结果存在数字法规 ID 时生成。
- `text`：标题以及上游返回的引文、状态、摘要等可读信息，压缩为单行。

候选数量受 `recallLimit` 限制，默认 10，最大 50。没有可解析 ID 或标题的结果会被跳过，不会伪造 ID。搜索失败返回 `{ok:false, latencyMs, error:{kind:"api", message}}`。

## 上游工具与中间转换

| 业务能力 | 上游工具 | 中间转换 |
|---|---|---|
| 读取公司 | `lookup_company` | 校验并规范化 CUI，去掉 `RO` 前缀，以 `{cui}` 调用。 |
| 读取法规 | `get_legal_act` | 把地址中的数字字符串转为数字 ID，优先以 `{actId}` 调用；若上游明确报参数名错误，则改用 `{id}` 重试。 |
| 搜索法规 | `search_legislation` | 把查询压缩为单行，优先以 `{query}` 调用；若上游明确报参数名错误，则改用 `{q}` 重试。 |
| 结果解析 | 上述工具 | 优先读取 MCP `structuredContent`；否则解析 `content[].text` 中的 JSON。仅从搜索结果中识别 `actId`、`act_id`、`lawId`、`legalActId` 或 `id` 作为法规 ID。 |

参数重试只在上游返回参数校验类错误时进行，不用于认证、额度、未找到或网络错误。材料没有给出完整的 MCP 工具输入 Schema，因此 `get_legal_act` 与 `search_legislation` 的参数名属于基于文档的兼容处理；如上游实际字段不同，需要按真实 Schema 修正。

## 部署与凭据

1. 将四个文件放入扩展包并加载 `asg-extension.json` 与 `gateway.yaml`。
2. 为网关进程设置环境变量 `HTR_AUTHORIZATION`。变量值必须是完整的授权头内容，即 `Bearer <你的 HowToRomania API Key>`，不要把密钥直接写进 YAML。
3. `gateway.yaml` 中每个上游原生工具都有独立的 `adapter_only` 来源，`extensions.howtoromania-524b02e8.mcp_sources` 只引用这三个私有来源。
4. 上游按调用计费，认证失败、参数错误和 402 额度不足不会得到业务对象。材料说明官方提供受限的公开演示密钥和免费初始额度的注册密钥，但本包不包含任何实际凭据，部署者应通过上游文档提供的方式自行获取并配置有效密钥。

## 未实测情况

本适配器依据任务提供的 README、技能说明和仓库元数据编写，未在真实网关上连接上游执行，也未使用任何密钥实测。具体未确认项包括：

- `get_legal_act` 的正式输入字段是 `actId` 还是 `id`，以及返回对象中法规文本的具体字段名。
- `search_legislation` 的正式输入字段是 `query` 还是其他名称，以及结果数组字段和 ID 字段的准确名称。
- 上游 MCP 错误文本的固定格式；当前仅按常见认证、额度、未找到和参数错误关键词分类。
- 上游对 `lookup_company` 成功响应的精确字段结构；当前原样保留结构化结果。

上线前应使用有效凭据分别实测 `company=14399840`、`law=798` 和一次罗马尼亚语法规检索，并按真实返回调整字段映射。
