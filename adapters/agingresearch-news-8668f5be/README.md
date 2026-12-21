# AgingResearch.News 适配器说明

## 上游与地址

- 上游：AgingResearch.News MCP，MCP Registry 名称为 `news.agingresearch/agingresearch-news`，版本 `1.3.1`。
- 上游仓库：`paperfoot/agingresearch-news-mcp`，证据中给出的修订为 `a9fb8fbc5e568d7360ba1eeee1524d4fe4b097ec`。
- 远端地址：`https://agingresearch.news/api/mcp`，传输方式为 Streamable HTTP。
- 上游定位：检索新发表的衰老研究论文，并按证据质量判断；同时覆盖临床试验、资助、药物管线、会议、资产和领域新闻。

## 部署

- 本适配器不需要安装 npm 包，也不使用本地 stdio 进程；`gateway.yaml` 直接绑定远端 HTTP MCP。
- 已绑定材料中列出的公开只读工具：`search_papers`、`list_papers`、`get_paper`、`list_stories`、`find_entities`、`get_entity`、`list_claims`、`list_trials`、`get_trial`、`list_news`、`list_grants`、`list_conferences`、`get_conference`、`list_assets`、`get_asset`、`count_pipeline`。
- 未绑定写操作或需要账户上下文的工具：`follow`、`unfollow`、`start_ultradeep`、`ask_arn`、`get_ask_answer`、`list_follows`、`list_questions`。

## 凭据要求

- 上游说明称，未登录时可以进行查询，但受每日次数限制；登录免费账户后可以关注主题、提问和查看个人内容。
- 本配置未设置任何认证头，也不包含实际凭据。若后续需要账户能力，应通过环境变量注入，例如在网关配置中使用 `env:NAME` 占位，不要把密钥写入文件。
- 当前绑定的工具均按公开读取配置，但受每日限额影响时上游可能返回限流或鉴权错误。

## 当前实现范围与未实测情况

- 目前 `objects` 为空，`provides` 为空，`index.mjs` 不注册对象或搜索引擎。这是有意为之：材料只给出了工具名称和用途概述，没有提供任何工具的入参 Schema、出参 Schema、稳定的新闻/论文 ID 格式、分页参数或真实响应样本。
- 因此无法在不猜测上游接口的前提下，为 `news`、`paper` 给出真实可用的 `examples`，也无法保证冷启动 `resolve`、列表翻页或搜索参数映射正确。按照“不猜测上游接口、不伪造 ID、不用空壳冒充数据”的要求，本适配器暂不声明这些对象。
- 上述网关绑定和远端地址来自公开连接信息，但本环境未实际调用验证；工具参数、返回结构、限额行为和认证要求均未实测。
- 如需补齐 `news` 和 `paper` 对象及搜索能力，需要上游开发者文档中的完整工具 Schema、真实对象 ID 示例，以及至少一组脱敏的真实响应样本。
