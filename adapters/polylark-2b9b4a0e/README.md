# PolyLark 只读适配器

## 上游与地址

- 适配器 ID：`polylark-2b9b4a0e`
- 上游平台：PolyLark，注册表条目 `com.polylark/translate`
- 上游仓库：`lvyinchao/polylark-agents`，revision `6b4e6c8ce3b73a36d60ad7fea599ed07bd7cb7c7`
- 上游 MCP 地址：`https://polylark.com/mcp`，Streamable HTTP
- 适配器只通过 `ctx.mcp.call` 访问以下只读工具：`polylark_catalog`、`polylark_balance`

## 对象与地址

| 对象类型 | 地址格式 | 上游工具 | 说明 |
|---|---|---|---|
| `catalog` | `polylark-2b9b4a0e@catalog=all` | `polylark_catalog` | 公开服务目录，包含格式、语言、计费单位、价格与限制；无需凭据 |
| `balance` | `polylark-2b9b4a0e@balance=account` | `polylark_balance` | 账户积分余额与密钥剩余额度；需要凭据 |

两个对象均直接返回上游 `structuredContent`；若上游只返回文本内容，则解析其中的 JSON。目录中的价格、格式、语言和限制不会拆分为独立对象，因为材料未提供服务目录的字段级 Schema，无法可靠定位各模式条目。

## 凭据要求

- `catalog`：公开可读，不需要 `POLYLARK_TOKEN`，网关配置中未附加认证头。
- `balance`：需要 `POLYLARK_TOKEN`。在 PolyLark 的 Agent 密钥管理页登录后生成密钥，并仅通过客户端私密环境变量 `POLYLARK_TOKEN` 提供；网关使用 `Authorization: "env:POLYLARK_TOKEN"` 注入，不要写入提示词、参数或源码。密钥受累计积分上限约束，撤销后私有工具不可用。

## 部署

无需本地安装包或额外依赖。将 `gateway.yaml` 片段合并到网关配置，并保留两个独立的上游工具实例；`catalog` 实例不配置认证头，`balance` 实例从环境变量读取密钥。网关运行时需为 `balance` 准备 `POLYLARK_TOKEN`；仅使用 `catalog` 时无需该变量。

## 未适配的能力

- `polylark_quote`：需要上传文件内容并获取临时报价，报价不能仅凭已知 `quote_id` 重新读取，无法做成冷启动对象。
- `polylark_submit`、`polylark_status`、`polylark_download`：提交属于写操作；任务 ID 由提交产生，不能伪造示例，因此未暴露任务对象或下载对象。
- 未提供搜索能力：材料没有可验证的目录检索参数或结果结构，不能可靠实现搜索。

## 未实测说明

本次未连接 PolyLark 实测，也未验证任何凭据。实现仅依据所给 README 与注册表元数据中明确列出的工具名，以无参数方式调用 `polylark_catalog` 和 `polylark_balance`；材料未提供这两个工具的完整输入 Schema 和响应字段定义，因此仅做对象级透传，不假设具体字段。若上游要求额外参数、更改工具名或返回非对象结构，适配器会报错，需要按最新接口调整。
