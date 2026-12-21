# crp-6eb4b14f（CRP 排放因子适配器）

## 上游与地址
- 上游：CRP（Carbon accounting platform），代码仓库 `z3green/carbon`，版本 `1.0.0`。
- MCP 远端地址：`https://app.crp.eco/api/mcp`（Streamable HTTP）。
- 官网：`https://crp.eco`。
- 适配器 ID：`crp-6eb4b14f`；对象引用格式：`crp-6eb4b14f@emission=<id>`。

## 提供的对象与能力
- 对象 `emission`：CRP 中的排放因子记录，只读查询。`resolve` 会先按 ID 直接获取，失败后在因子查询结果中做精确 ID 匹配。
- 搜索能力 `gateway.search:crp-6eb4b14f`：按关键词调用上游排放因子查询工具，返回单行文本结果及 `crp-6eb4b14f@emission=<id>` 引用。
- 仅调用上游只读查询工具，不调用任何创建或编辑草稿排放的写操作。
- 示例 ID（如 `ef_001`）仅示意引用格式，不代表上游真实记录，也未经验证。

## 部署
- `gateway.yaml` 使用远端 `http` 传输绑定两个只读原生工具 `query_emission_factors` 与 `get_emission_factor`，均由 `crp-6eb4b14f` 扩展独占使用。
- 不提供 `npx` 或本地启动方式；所有调用均通过 `ctx.mcp.call` 完成。

## 凭据要求
- 上游可能需要登录凭据。网关配置通过 `Authorization: env:CRP_API_KEY` 注入访问令牌，实际值仅在部署环境变量 `CRP_API_KEY` 中设置，配置中不包含真实密钥。
- 未配置该环境变量时，若上游要求鉴权，`resolve` 会抛出 `OBJECT_AUTH_REQUIRED`，搜索返回 `error.kind = "auth"`。
- 若上游对当前部署使用 OAuth 而非静态令牌，需要由宿主网关注入对应的 `Authorization` 头。

## 未实测情况
- 给定材料只包含服务描述与远端地址，未提供上游工具的入参 Schema、响应结构和真实 ID 示例，因此尚未对上游进行实测。
- 上游实际只读工具名称与 `get_emission_factor`、`query_emission_factors` 等常见命名可能不同；实现中对若干常见只读工具名做了兼容探测，若全部不可用或字段结构不一致，将返回 `OBJECT_NOT_FOUND` 或搜索接口错误。
- 对象字段归一化仅依据通用排放因子结构（`id`、`name`、`unit`、`value`、`category` 等），未验证与上游真实响应的对应关系。
