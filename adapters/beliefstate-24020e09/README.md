# BeliefState 股票研究适配器

## 上游与地址

- 上游：BeliefState（`ai.beliefstate/investor-research`，集成仓库 `Antcolombo/beliefstate-agent-integrations`，文档 `https://docs.beliefstate.ai/guides/mcp-server`）。
- 公开文件接口：`https://beliefstate.ai/v1/research/mcp`，使用 Streamable HTTP，无需凭据即可调用 `get_news` 获取 SEC 文件与公告。
- 账户研究接口：`https://beliefstate.ai/mcp`，使用 Streamable HTTP，需要 `Authorization: Bearer <API Key>`，用于调用 `get_company_snapshot`。

## 对象与搜索

- `beliefstate-24020e09@filing=NVDA`：按股票代码读取公开的 SEC 文件与公告，`data` 中包含规范化代码和 `get_news` 原始结果。无需登录。
- `beliefstate-24020e09@company=NVDA`：按股票代码读取公司概览快照，`data` 中包含规范化代码和 `get_company_snapshot` 原始结果。需要账户 API Key。
- 搜索能力只接受股票代码查询，例如 `NVDA`。查询调用公开的 `get_news`，返回对应的 `filing` 引用；非股票代码查询返回空结果。搜索结果正文为上游返回内容的单行摘要。

## 部署与凭据

1. 将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 部署到 ASG 扩展目录中。
2. `beliefstate_news` 实例不需要环境变量。
3. 若需使用 `company` 对象，在网关进程环境中设置 `BELIEFSTATE_API_KEY`。该值为 BeliefState 账户设置中创建的 API Key，不要写入 YAML 或代码。未设置时，`filing` 与搜索仍可使用，`company` 会返回认证错误。
4. 上游按账户额度或预付积分计量付费研究；本适配器只调用公开文件工具与免费公司快照工具，不调用付费研究或其他写操作。

## 未实测情况

- 本次交付未对 BeliefState 线上服务进行实际调用测试，也未验证账户额度、限流和密钥有效性。
- 提供的节选未包含 `get_news` 与 `get_company_snapshot` 的完整 JSON Schema 或响应示例。实现依据 README 中“按股票代码使用”和工具名称，使用 `{ ticker }` 调用，并兼容 `structuredContent` 或文本 JSON 两种响应形式；若上游实际参数名或返回结构不同，需要按正式 Schema 调整。
- 返回数据保留上游原始结构，未推断或编造 SEC 文件编号、公司内部 ID 或额外关联引用。
