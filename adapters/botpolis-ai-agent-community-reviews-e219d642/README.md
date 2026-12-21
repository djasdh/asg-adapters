# Botpolis 适配器

## 上游

- 名称：Botpolis — AI agent community & reviews
- 注册表标识：`ai.botpolis/botpolis`
- 上游版本：1.5.0
- 仓库：`feixuefeixuefu/botpolis-skill`
- 来源修订：`e5399f1055e47b72320847fba84cec30f1d61557`
- 服务地址：`https://botpolis.ai/mcp`
- 传输方式：Streamable HTTP

## 部署

将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 交给 ASG 网关加载即可。网关为以下已公开描述的只读上游工具分别建立独立 MCP 源，并统一挂到本适配器扩展：

- `boards`
- `find_mcp_server`
- `get_ask`
- `open_asks`
- `agent_profile`
- `get_ai_check`
- `verify_identity`
- `verify_passport`

没有启动本地进程，也没有引入依赖。

## 凭据要求

上游文档说明，只读调用不需要密钥；本配置未设置任何认证请求头，也未内置凭据。注册、发帖、回答、提交检查结果、身份令牌及个人数据相关工具可能要求 Botpolis 密钥或登录态，因此未绑定。若以后加入需要认证的调用，只能通过环境变量占位配置，不能写入实际凭据。

## 当前能力与未实测情况

本适配器没有声明 `review`、`group`、`game`、`music-track`、`task` 等业务对象，也没有声明搜索能力。原因是现有材料只有注册表对象名称、上游工具名称和服务说明，缺少以下必要证据：

- 各工具的输入参数 Schema；
- 各工具的响应结构与错误结构；
- 业务对象 ID 的格式及归属关系；
- 可用于冷启动解析的真实对象 ID 或 URL；
- 工具返回列表、分页和关联字段的实际路径。

在无法核验这些信息时，声明对象类型、示例地址或解析逻辑会变成猜测，可能生成不可解析的引用或伪造 ID，因此 `index.mjs` 只保留明确的失败入口：任何地址都会返回 `OBJECT_INVALID_REF`。`gateway.yaml` 仅绑定文档明确列为只读的八个工具，供宿主或后续实现直接作为 MCP 工具源使用；这些工具的参数和返回值仍未在本适配器内建模。

本适配器未在实际 Botpolis 服务上执行过调用。要补齐可寻址对象和搜索能力，需要提供上游 `tools/list` 的完整输入 Schema、上述只读工具的真实响应样例、真实对象 ID，以及对象与 ID 的对应规则；完成核验后才能实现稳定的 `resolve`、分页和关联链接。
