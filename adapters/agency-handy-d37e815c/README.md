# Agency Handy 适配器

- 适配器 ID：`agency-handy-d37e815c`
- 上游：Agency Handy MCP（`com.agencyhandy/mcp`，版本 `1.14.0`），Streamable HTTP 端点 `https://mcp.agencyhandy.com/`。
- 上游仓库：`https://github.com/AgencyHandy/agencyhandy-mcp`，固定修订 `3d9f1ab5fbfd8738d235ca751cb7cf70aed4bfe2`。
- 部署方式：直接连接远端 MCP，无需本地安装。`gateway.yaml` 按原生工具分别绑定 `ah_dashboard_digest`、`ah_cash_risk`、`ah_client_churn_risk` 三个只读实例。

## 对象与地址

| 类型 | 地址 | 上游工具 |
| --- | --- | --- |
| `dashboard_digest` | `agency-handy-d37e815c@dashboard_digest=overview` | `ah_dashboard_digest` |
| `cash_risk` | `agency-handy-d37e815c@cash_risk=overview` | `ah_cash_risk` |
| `churn_risk` | `agency-handy-d37e815c@churn_risk=overview` | `ah_client_churn_risk` |

这三个地址是固定的只读入口，每次 `resolve` 都会直接调用对应的上游工具，不依赖先前的搜索、工具列表或会话。`overview` 是适配器定义的固定别名，不是上游业务记录 ID。

## 凭据要求

上游支持 OAuth 2.1 登录，也支持工作区 API Key。本 `gateway.yaml` 片段固定使用 API Key：

1. 在 Agency Handy 的 **Settings → Workspace Config → API Key** 中生成密钥。
2. 设置环境变量 `AGENCY_HANDY_AUTHORIZATION`，值为完整的 `Bearer <工作区 API Key>`，包含 `Bearer` 前缀。
3. 不要把密钥写入仓库、manifest 或 YAML。

未配置该变量或密钥无效时，上游调用会失败；适配器会尽量将其归类为 `OBJECT_AUTH_REQUIRED`。OAuth 2.1 属于交互式授权流程，本网关片段未配置 OAuth 回调，因此未在 `gateway.yaml` 中启用。

## 范围与未实现项

- 只读：只绑定并调用上述三个只读工具，不调用创建、更新、发送或删除类操作。
- 不提供搜索能力：现有材料没有给出可验证的搜索工具、查询参数或结果结构，因此 `provides` 为空，也没有声明 `search_engines`。
- 未声明 `project`、`task`、`agency`、`access-token`、`api` 等对象：节选只给出了对象类别，没有对应读工具名称、参数 Schema 或稳定 ID 格式。为避免猜测接口和伪造引用，本适配器未实现这些对象。`access-token` 与 `api` 本身也不适合作为默认暴露的业务数据对象。

## 未实测与已知假设

- 尚未连接真实 Agency Handy 工作区执行端到端验证，也未验证网关对 `env:AGENCY_HANDY_AUTHORIZATION` 的替换细节。
- 节选未包含三个工具的参数 Schema；实现依据工具名称和只读用途，以空参数 `{}` 调用。若实际工作区要求必填参数，上游会返回错误，适配器会按 `OBJECT_UPSTREAM_ERROR` 或 `OBJECT_AUTH_REQUIRED` 处理，而不会把错误包装成对象数据。
- 返回数据优先取 MCP 的 `structuredContent`；没有该字段时，尝试把首个文本内容解析为 JSON。数据不是 JSON 对象时视为上游格式错误。
- 对象 Schema 仅约束为 JSON 对象，具体字段以上游实际响应为准。
