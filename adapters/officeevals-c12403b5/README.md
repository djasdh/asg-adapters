# OfficeEvals 单源适配器

## 上游与地址

- 上游：OfficeEvals MCP，仓库 `kevintheo-ai/officeevals-mcp`，文档地址 `https://officeevals.com/docs/mcp`。
- MCP 地址：`https://officeevals.com/mcp`，使用 Streamable HTTP，无需本地进程或 npm 包。
- 适配器仅绑定上游的只读工具：`list_jobs`、`get_leaderboard`、`search_test_sets`、`get_test_set`、`search_models`、`get_result`、`read_test_file`。写入工具 `upload_result` 未绑定，也不会被调用。

## 已提供的对象

- `jobs=all` 对应 `list_jobs`，返回 OfficeEvals 的公开办公任务索引及每个任务下表现最好的已核验本地与云端模型。示例：`officeevals-c12403b5@jobs=all`。
- 该对象直接返回上游响应数据，不猜测上游字段，也不把工具列表或错误包装成业务对象。

## 部署

将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 合并到现有网关配置，保持各 source 键和 `mcp_sources` 引用一致。`index.mjs` 通过 `ctx.mcp.call('officeevals_list_jobs', {})` 访问上游，不依赖之前的搜索、会话或工具列表。

## 凭据要求

- `jobs=all` 当前公开读取，不需要账号、API Key 或额外请求头，因此配置中没有 `env:` 密钥占位符。
- 其他已绑定的只读工具中，排行榜、测试集、模型和结果按上游说明无需账号。
- `read_test_file` 需要登录或 API Key，并且需要用户在浏览器中先同意对应测试集版本；本适配器未将其封装为可解析对象。
- 未提供、也未写入任何实际凭据。

## 未实测与限制

- 未在联网环境中实际调用上游；实现只依据所给注册信息、地址和 README，未获得各工具的完整输入、输出 Schema。
- 因此目前仅对无参数且用途明确的 `list_jobs` 提供对象地址；其他工具虽已绑定，但没有猜测参数名或响应结构后伪造对象、ID、搜索能力或分页链接。
- 上游可能限流；适配器失败时抛错，未知地址返回 `OBJECT_INVALID_REF`。
