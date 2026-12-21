# parseapi-74e9673e

ParseAPI MCP 的单源只读适配器。适配器身份为 `parseapi-74e9673e`，上游平台是 ParseAPI MCP（`com.parseapi/mcp`），两者分开命名。

## 上游与地址

- 上游：ParseAPI MCP，仓库 `parseapi/mcp`，清单登记版本 `1.16.0`。
- 托管地址：`https://mcp.parseapi.com`，采用 Streamable HTTP。
- 网关通过 `X-API-Key` 请求头传递 `PARSEAPI_KEY`。该占位符来自部署环境，不写入仓库。
- 仓库 README 的本地 stdio 示例使用 `parseapi-mcp@2.0.0`，与清单登记的 `1.16.0` 不一致；本适配直接使用托管地址，不依赖本地 npm 包。

## 对象与调用

| 对象 | 引用示例 | 上游工具 | 调用参数 |
| --- | --- | --- | --- |
| `email` | `parseapi-74e9673e@email=hello@example.com` | `email` | `{email}` |
| `place` | `parseapi-74e9673e@place=1600%20Pennsylvania%20Ave%20NW%2C%20Washington%2C%20DC` | `address_search` | `{query}` |
| `weather` | `parseapi-74e9673e@weather=38.8977,-77.0365` | `weather` | `{lat, lon}` |

`place` 的引用值是经过 URL 编码的地址或地点查询文本；解析时调用 `address_search`，并在常见的结果数组位置中取首条匹配。`weather` 只接受十进制度经纬度，格式为 `weather=<纬度>,<经度>`。对象数据保留上游返回的 JSON，业务关联没有可核实的上游字段，因此不生成 `links`。

## 凭据与权限

需要在网关进程环境中设置 `PARSEAPI_KEY`，值来自 ParseAPI 控制台的 API 密钥。托管服务虽然支持浏览器登录，但本网关配置只发送 `X-API-Key`，不实现 OAuth 登录流程，所以无密钥的请求不能冷启动读取。上游套餐额度、团队角色和付费检查限制仍会生效；本适配只调用上述查询工具，不启动批量任务，也不调用写操作。

## 部署

将 `gateway.yaml` 中的三个源绑定到 `parseapi-74e9673e` 扩展，并在运行网关的环境中注入 `PARSEAPI_KEY`。`adapter_only: true` 表示这些源只供适配器解析对象，不作为通用工具直接暴露。

## 未实测与已知限制

- 当前材料没有提供可用的凭据，也没有给出上游实际响应样本，因此三类对象均未做联网实测。
- 文档明确列出了工具名和部分参数示例，但没有给出 `email` 与 `weather` 的完整参数说明；实现按工具命名和地理工具的坐标惯例使用 `{email}` 与 `{lat, lon}`，需在有密钥后确认。
- `address_search` 的响应结构未在材料中给出，首条结果的提取覆盖常见数组字段；如果上游新增包装层或返回不同字段，解析可能失败。
- `place` 只暴露首条匹配，不提供其余候选和翻页；它表示一次地址查询的结果，不是上游稳定地点 ID。
- 错误码根据工具错误文本做有限分类：认证相关归为 `OBJECT_AUTH_REQUIRED`，明确未找到归为 `OBJECT_NOT_FOUND`，其他错误保留原消息。
