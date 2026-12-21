# Oceanir 适配器说明

## 上游与地址

- 上游：Oceanir MCP，仓库 `Oceanir/oceanir-mcp`，版本 `0.2.0`。
- 远端地址：`https://mcp.oceanir.ai`，传输类型为 Streamable HTTP。
- 适配器 ID：`oceanir-1235e8c5`。

## 部署

`gateway.yaml` 将上游的只读或分析类原生工具逐个绑定为独立源，并以 `adapter_only: false` 交给网关直连：

- `find_scene`
- `check_location_claim`
- `get_case`
- `list_cases`
- `list_past_scenes`
- `check_credits`
- `get_usage`

上传、存储、建案和加场景等写操作未绑定。调用分析和查询工具可能消耗账户额度，具体以 Oceanir 服务端为准。

如果部署环境只暴露 ASG 对象而不暴露原生 MCP 源工具，本片段不会产生可用入口，需要在获得正式 Schema 后再实现对象适配器。

## 凭据要求

上游使用 OAuth 登录；能够发送 Bearer 头的客户端也可以使用 Oceanir 的受限 agent token。网关配置仅引用环境变量 `OCEANIR_ACCESS_TOKEN`，不包含实际凭据。

启用前需要自行取得有效 token，并确保部署平台按该变量名注入。未提供 token 时，远端工具会拒绝请求，本适配器不提供无凭据的公开访问能力。

## 为什么没有对象和搜索能力

所给材料只有工具简介，没有以下必要信息：

- `location`、`map`、`place` 的稳定标识格式或可复用引用；
- `find_scene`、`check_location_claim` 等工具的入参字段名、必填项和响应结构；
- 可直接冷启动读取的公开示例结果或公开动态数据接口。

因此不猜测参数名，不把图片 URL、案例描述或模型生成的名称伪装成对象 ID，也不声明无法保证结果的搜索能力。`objects` 和 `provides` 保持为空，`index.mjs` 仅作为合法入口存在。

## 未实测情况

未对远端执行网络请求，未验证 OAuth 流程、token 权限、响应字段、限额、超时表现或任何工具调用结果。上述部署和凭据说明均来自所给材料；实际可用性需在具备有效凭据的环境中验证。
