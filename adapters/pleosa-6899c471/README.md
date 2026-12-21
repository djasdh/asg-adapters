# Pleosa 只读 ASG 适配器（pleosa-6899c471）

## 上游与地址

- 上游服务：Pleosa，MCP 服务器 `com.pleosa/mcp`，版本 `1.0.3`。
- 仓库：`https://github.com/pleosa-public/mcp`。
- MCP 地址：`https://www.pleosa.com/api/v1/mcp`。
- 传输方式：Streamable HTTP，无状态，不需要建立或保持 MCP 会话。
- 适配器身份 `pleosa-6899c471` 与平台身份 `com.pleosa/mcp` 分开使用；地址格式为 `pleosa-6899c471@<类型>=<值>`。

## 提供的能力

- `pleosa-6899c471@capability=<id>`：通过只读工具 `list_capabilities` 读取能力清单，再按能力 id 定位单项能力，返回上游能力对象。文档中可确认的能力 id 有 `text-to-image`、`product-commercial`、`voiceover`、`storybook`、`movie`。
- `pleosa-6899c471@collection=capabilities`：返回全部能力引用的集合，集合行内嵌在 `data.items` 中。
- `pleosa-6899c471@account=me`：通过只读工具 `get_account` 返回当前密钥对应账户的信息。账户固定由凭据确定，不接受任意账户 id。
- 搜索入口 `gateway.search:pleosa-6899c471`：读取 `list_capabilities` 后，按关键词过滤能力清单并返回能力引用。这是对上游能力清单的本地过滤，不是上游全文搜索服务。

适配器只调用只读工具 `list_capabilities` 和 `get_account`，不调用 `generate`、`cancel_job`、`run_app_tool` 等写操作。

## 凭据要求

虽然上游的 `initialize` 和 `tools/list` 不需要密钥，但文档说明每次工具调用都需要 API 密钥；本适配器读取能力、账户和搜索时都会调用工具，因此需要配置凭据。

- 部署时设置环境变量 `PLEOSA_API_KEY`，值为 Pleosa 控制台 **Settings → Developer** 创建的 API 密钥。
- 网关配置只引用 `env:PLEOSA_API_KEY`，仓库中不包含实际凭据。
- 上游要求密钥放在服务端，不应写入浏览器代码或公开仓库。
- 账户需要有效的付费套餐或已购买积分包；不符合条件时上游可能返回 `403 plan_required`。缺少密钥、密钥失效或账户不满足条件时，适配器以 `OBJECT_AUTH_REQUIRED` 报错。

## 部署

1. 按 `gateway.yaml` 部署两个上游工具绑定，均指向 `https://www.pleosa.com/api/v1/mcp`，统一从环境变量读取 Authorization。
2. 设置 `PLEOSA_API_KEY`。
3. 将 `pleosa-6899c471` 扩展绑定到上述两个工具源。扩展入口为 `index.mjs`，提供对象读取和搜索运行时。
4. 上游为远端无状态 HTTP 服务，不需要本地 npm 包或 stdio 子进程。

## 未实测与限制说明

- 本文档依据提供的仓库说明和服务器元数据编写，未使用真实 API 密钥进行联网实测。
- 上游文档未给出 `list_capabilities` 的完整响应 Schema 或分页字段。适配器支持顶层数组，以及 `capabilities`、`items`、`data` 数组包装；若实际响应结构不同会明确报错，不会把错误响应当作数据返回。
- 未声明作业（job）、应用工具或生成结果对象，因为现有材料没有提供这些对象可用的 id 格式或实际示例，无法保证冷启动地址可解析。生成能力本身以 `capability` 对象公开，作为发起对应生成时可读取的业务目录。
- 搜索只支持对已知能力清单做关键词匹配，不推断上游不存在的查询参数，也不承诺覆盖作业或其他动态记录。
