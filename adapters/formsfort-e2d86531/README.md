# FormsFort 表单状态适配器（formsfort-e2d86531）

## 上游
- 上游：FormsFort MCP（`registry:com.formsfort.www/formsfort`，版本 0.2.0）。
- 地址：`https://www.formsfort.com/mcp`，传输方式为 Streamable HTTP。
- 文档同时提供 stdio 包 `@formsfort/mcp@0.2.0`（需 Node.js 22.18+）；本适配器使用远端 HTTP，无需本地进程。

## 能力与对象
- 对象 `form`：地址格式 `formsfort-e2d86531@form=ff_<公开 slug>`，调用上游 `get_form_status`，按文档所述用公开 slug 查询表单的审批/激活状态。
- 上游 `create_form` 是写操作（需所有者同意、邮箱审批并会发送邮件），按要求不绑定、不调用。
- 上游 `get_form_snippet` 需要 slug 生成嵌入代码，属于派生产物且同样依赖真实 slug，本适配器未暴露为独立对象。
- 未提供搜索能力：上游文档没有可查询的搜索接口。

## 凭据要求
- 查询公开 slug 状态按文档无需凭据或令牌，`gateway.yaml` 中不含任何认证头或密钥。
- 文档中的所有者操作（创建、审批、恢复密钥等）需要邮箱与私密凭据，不在本只读适配器范围内，也不应交给代理。

## 部署
- 将 `gateway.yaml` 中的 `formsfort_get_form_status` 实例与 `formsfort-e2d86531` 扩展片段并入网关配置，确保 `index.mjs` 与 `asg-extension.json` 位于扩展目录。

## 未实测与注意事项
- 本适配器仅依据仓库 README 与 MCP 注册信息编写，未对线上 `https://www.formsfort.com/mcp` 做实际调用验证。
- 示例地址 `formsfort-e2d86531@form=ff_a1b2c3d4` 仅演示文档所述的 `ff_` 开头 slug 格式，不代表已验证存在的在线表单；真实使用需替换为实际的公开 slug。
- 响应优先取 `structuredContent`，否则解析首个文本内容为 JSON；上游错误文本按关键词映射为 `OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`，其余原样报错，不把工具错误当作对象返回。
- 若上游返回字段或错误文案与文档不符，可能需要调整解析与错误映射。
