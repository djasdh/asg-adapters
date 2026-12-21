# rblvnt. Agents 适配器

## 上游与地址

上游为 `rblvnt. Agents`，MCP 端点为 `https://agents.rblvnt.com/mcp`，使用 Streamable HTTP，不需要 API 密钥。适配器标识为 `rblvnt-agents-8d52bb7f`。

本适配器只暴露材料中有明确工具名和参数说明的只读能力：

- `rblvnt-agents-8d52bb7f@reading=bitcoin-cycle`：对应 `bitcoin_cycle`，参数为 `{}`。
- `rblvnt-agents-8d52bb7f@market=cash` 和 `rblvnt-agents-8d52bb7f@market=futures`：对应 `market_snapshot`，参数为 `{"market":"cash"}` 或 `{"market":"futures"}`。
- `rblvnt-agents-8d52bb7f@meter=fourth-turning`：对应 `apocalypse_meter`，参数为 `{}`。

登记信息中的 `group`、`news`、`weather` 分类没有给出对应工具名、参数或响应结构，因此没有猜测或暴露这些能力。社区读取工具 `get_community` 也因缺少参数和响应说明而未暴露。工具错误会作为错误返回，不会被当作业务对象。

## 部署

将 `gateway.yaml` 中的 `search.sources` 和 `extensions` 片段并入网关配置，把 `index.mjs` 与 `asg-extension.json` 放在同一扩展目录。网关按适配器清单加载入口，每个上游原生工具分别绑定到一个 MCP 源实例。

## 凭据要求

无需凭据，只需能够访问上述 HTTPS 端点。若部署环境需要出站代理，应配置网络访问；没有使用任何 `env:` 密钥占位。

## 未实测与使用限制

本适配器依据所给文档编写，未对远端端点进行实际调用或连通性测试，也未验证当前工具清单、返回字段、限流或服务可用性。返回值只检查工具错误和 JSON 对象结构，不保证数据时效或字段完整性；比特币周期阶段为示例性读数，行情可能延迟，历史模型不代表危险程度。

适配器仅执行读取操作。`sign_guestbook`、`request_feature`、`support_feature` 等可能发布公开内容的工具未绑定，也没有实现搜索能力，因为材料未证明存在可用的搜索接口。
