# The Infxl Angle 适配器

## 上游与部署

- 适配器 ID：`the-infxl-angle-12e22efc`
- 上游项目：`infxl/angle-mcp`，MCP Registry 名称：`com.infxl/angle`
- 上游 MCP 地址：`https://mcp.angle.app.infxl.com/mcp`
- 接入方式：远端 Streamable HTTP，托管服务，无需本地安装或启动进程。
- `gateway.yaml` 为每个只读原生工具单独绑定一个远端实例，全部注册到本适配器的 `mcp_sources`。
- 仅绑定文档标为只读的工具：`get_sample_brief`、`check_company`、`get_brief`、`list_briefs`、`get_account`。
- 未绑定 `request_brief`：上游文档标明其为非只读工具，会在简报生成完成时消耗额度，本适配器不调用写操作。

## 凭据要求

- 已配置 `X-API-Key` 发送环境变量 `INFLX_ANGLE_API_KEY` 的值。该值应为上游签发的 API Key，格式如 `infxl_live_...`；请勿把实际值写入仓库或本文档。
- `get_sample_brief` 无需登录或 API Key，对应 `sample-brief=sample`，可直接用于验证连通性。
- `check_company` 在上游文档中标注为免费，但未明确说明是否允许完全匿名调用；本适配器为该源注入 `X-API-Key`。若环境变量未提供，能否匿名调用取决于网关对缺失环境变量的处理，未实测。
- `get_brief`、`list_briefs`、`get_account` 需要账户凭据，对应对象在未配置有效 API Key 时应返回 `OBJECT_AUTH_REQUIRED`。
- 上游支持 OAuth 登录，但本适配器不实现交互式 OAuth 流程；通过网关使用时请配置 API Key。API Key 由购买额度后在上游创建。

## 可寻址对象

| 对象类型 | 地址 | 上游工具 | 说明 |
| --- | --- | --- | --- |
| `sample-brief` | `the-infxl-angle-12e22efc@sample-brief=sample` | `get_sample_brief` | 公开示例简报，无需凭据 |
| `company` | `the-infxl-angle-12e22efc@company=<domain>` | `check_company` | 检查域名并返回额度信息，例如 `company=stripe.com` |
| `brief` | `the-infxl-angle-12e22efc@brief=<brief_id>` | `get_brief` | 获取指定简报，需要账户凭据 |
| `collection` | `the-infxl-angle-12e22efc@briefs=account` | `list_briefs` | 当前账户最近简报的引用列表，需要账户凭据 |
| `account` | `the-infxl-angle-12e22efc@account=self` | `get_account` | 当前账户额度和到期信息，需要账户凭据 |

`brief` 的真实 `brief_id` 需来自 `list_briefs` 的返回，或来自上游 `request_brief` 的结果。manifest 中的 `brief_example` 仅演示地址格式，不是已核验存在的真实简报 ID；`list_briefs` 只会用返回中实际出现的 `brief_id` 生成可解析引用。

## 响应处理与限制

- 优先读取 MCP `structuredContent`；没有时读取 `content` 中的文本并尝试按 JSON 解析；纯文本响应会包装为 `{ "content": "..." }`。
- `get_brief` 的纯文本结果会附带已知的 `brief_id`；`check_company` 会附带查询使用的规范化 `domain`。
- `list_briefs` 会从数组或 `briefs`、`items`、`results` 数组字段中提取条目，用 `brief_id` 或 `id` 生成 `brief` 引用。若上游返回了条目但无法识别任何 ID，适配器会报错，不会返回空列表冒充成功。
- 上游文档未说明 `list_briefs` 的分页参数，因此未实现分页链接。
- 当前没有可查证的搜索接口，未声明搜索能力，`provides` 为空。
- 错误信息会按文本归为 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或通用的 `OBJECT_READ_FAILED`；分类基于常见错误关键词，未必覆盖上游全部错误文本。

## 未实测说明

- 编写本适配器时没有调用线上服务，所有工具名、只读性和认证方式来自上游 README 与 Registry 信息。
- `check_company` 的参数名 `domain`、`get_brief` 的参数名 `brief_id`，以及 `list_briefs` 的响应字段，是根据上游文档描述推断的，尚未对真实服务验证。
- `get_brief` 默认返回的格式、真实 `brief_id` 的字符集、免费工具在缺少 API Key 时的实际行为，以及错误响应文本，均未实测。
- 若上游实际响应结构与上述推断不同，适配器会显式报错，而不是伪造对象数据。
