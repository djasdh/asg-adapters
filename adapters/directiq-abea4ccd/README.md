# DirectIQ 联系人适配器（directiq-abea4ccd）

## 上游与地址
- 上游：DirectIQ 官方托管 MCP，注册名 `com.directiq.mcp/directiq`，版本 0.4.0，仓库 `directiq/mcp`，修订 `887d15f46b739c36500efeb07c5b24dacb73e636`。
- 地址：`https://mcp.directiq.com/mcp`，传输方式为 Streamable HTTP（远端托管，无需本地安装）。
- 本适配器仅提供只读对象 `contact`（单个 DirectIQ 联系人）。
- 引用格式：`directiq-abea4ccd@contact=<id>`，其中 `<id>` 为 DirectIQ 联系人 ID，允许字母、数字、下划线和连字符。已知 ID 可直接冷启动 `resolve`，不依赖搜索、工具列表或历史会话。

## 能力范围
- 对象 `contact`：调用上游只读工具 `directiq_get_contact` 按 ID 读取单个联系人，返回其状态、标签、列表和属性值。
- 未实现 `email`、`form`：所给材料节选只给出了联系人相关工具的说明，缺少邮件、表单工具的可用名称与参数证据，按“只实现能查证的能力”原则不声明。
- 未启用搜索：材料只说明 `directiq_list_contacts` 是分页列表工具，但未给出结果行中联系人 ID 的字段结构和筛选参数细节，无法可靠生成可解析引用，故不注册搜索引擎。

## 凭据要求
- 需要 DirectIQ API 密钥，在 DirectIQ 控制台 **Settings → API Keys** 获取。
- 网关以请求头 `x-api-key` 传递密钥，`gateway.yaml` 中写为 `env:DIRECTIQ_API_KEY` 占位，部署时在网关环境中设置 `DIRECTIQ_API_KEY`；本文档不含任何实际凭据。
- 无有效密钥时，上游错误会被映射为 `OBJECT_AUTH_REQUIRED`；联系人不存在映射为 `OBJECT_NOT_FOUND`；其余上游错误原样抛出且不附加误导性错误码。

## 部署
1. 将 `asg-extension.json` 和 `index.mjs` 放入 ASG 插件目录。
2. 将 `gateway.yaml` 片段合并进网关配置（来源键 `directiq_get_contact`，扩展键 `directiq_abea4ccd`）。
3. 在网关进程环境中导出 `DIRECTIQ_API_KEY` 后启动或重载网关。

## 未实测情况
- 开发环境无 DirectIQ API 密钥，未对 `https://mcp.directiq.com/mcp` 发起真实调用，解析逻辑仅按公开文档描述编写。
- `directiq_get_contact` 的入参名按文档“按 ID 获取”推定为 `id`，若上游实际字段名不同需同步调整 `index.mjs` 中的调用参数。
- 联系人 ID 的实际格式未从上游客服文档中确认，正则采用较宽松的字符集；manifest 中的示例 `12345678` 仅示意格式，不是真实联系人的保证可用值。
- 上游返回结构假定为 `structuredContent` 或文本 JSON 中的单个联系人对象；若实际包裹在额外字段中，需要按真实响应调整校验与解包逻辑。
- 错误映射依据错误文本中的鉴权、未找到关键词推断，未逐一验证上游错误文案。
