# Two Bit 单源适配器（two-bit-17315639）

## 定位

本适配器只暴露从 Two Bit 业务接口可以直接冷启动读取的四类原子对象：账户检查、公司详情、人物资料和单个邮箱验证结果。所有上游访问都经过 `ctx.mcp.call`，不依赖先执行搜索、读取工具列表或复用会话。

未声明搜索能力。仓库材料没有给出 `POST /v1/people/search`、`POST /v1/companies/search` 的请求字段和 MCP 工具输入 Schema，无法在不猜测参数的前提下实现查询入口，因此 `provides` 保持为空。

## 业务对象与转换

| 对象 | 业务输入地址 | 上游工具 | 参数转换与读取 | 业务输出 |
| --- | --- | --- | --- | --- |
| `api` | `two-bit-17315639@api=health` | `check_key` | 固定调用空参数，读取健康检查结果。 | `{ type: "api", data }`，`data` 为上游返回的账户状态对象。 |
| `company` | `two-bit-17315639@company=<domain>` | `company` | 从地址取出域名，转为小写并校验域名格式，再调用 `{ domain }`。 | `{ type: "company", data }`，`data` 为上游公司详情对象。 |
| `email` | `two-bit-17315639@email=<address>` | `verify_emails` | 从地址取出邮箱，校验基本格式，再调用 `{ emails: [address] }`。 | `{ type: "email", data }`，`data` 为上游验证结果对象。 |
| `profile` | `two-bit-17315639@profile=<username>` | `profile` | 从地址取出用户名并校验格式，再调用 `{ username }`；不传 `fresh`，使用上游默认行为，避免触发额外的实时拉取。 | `{ type: "profile", data }`，`data` 为上游人物资料对象。 |

地址中的值会先做 URL 解码，因此 `email=ada%40example.com` 与 `email=ada@example.com` 都可用。对象没有附带 `links`；当前四类能力没有可由已知对象地址直接证明的关联对象引用。

上游 MCP 返回优先读取 `structuredContent`；没有该字段时解析 `content` 中的文本 JSON。空数据、非对象数据、非 JSON 响应以及 `isError` 都会抛错，不把错误包装成对象。认证相关错误映射为 `OBJECT_AUTH_REQUIRED`，其余上游错误映射为 `OBJECT_UPSTREAM_ERROR`，无效地址映射为 `OBJECT_INVALID_REF`。

## 上游工具名说明

`gateway.yaml` 按仓库中公开客户端方法名绑定 MCP 工具：`check_key`、`company`、`profile`、`verify_emails`。材料说明了 MCP 服务地址和端点用途，但没有附 MCP `tools/list` 的原始工具名清单。部署前应使用有效的 `X-API-Key` 执行一次工具列表查询，确认这四个名称与上游实际工具名一致；若不一致，只需同步修改 `gateway.yaml` 中的 `tool` 和 `index.mjs` 中对应的 `ctx.mcp.call` 名称。

## 部署

1. 在网关中加载 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 片段。
2. 在网关运行环境中设置 `TWO_BIT_API_KEY`。`gateway.yaml` 通过 `headers.X-API-Key: env:TWO_BIT_API_KEY` 注入密钥，不把密钥写入配置文件。
3. 上游传输方式为 Streamable HTTP，地址为 `https://api.twobit.ai/mcp`；每个原生工具单独绑定为一个 `adapter_only` MCP 源，并归入扩展 `two-bit-17315639`。

## 凭据与计费条件

Two Bit 的 MCP 服务要求 `X-API-Key`。未提供有效密钥时无法读取任何对象；无密钥场景也不会返回伪造数据。密钥可在 Two Bit 注册后获取，免费额度、按次计费及实时拉取费用由上游账户策略决定。本适配器默认不触发 `fresh=true`，但公司查询、人物资料和邮箱验证仍可能消耗上游额度；`api=health` 是检查密钥可用性的最低成本入口。

## 未实测事项

本次交付仅依据仓库 README、客户端源码、类型声明和 MCP 注册信息编写，没有在真实凭据下执行网络调用。因此以下内容需要在部署环境验证：四个 MCP 工具的实际名称和输入 Schema、各接口成功响应的具体字段、邮箱验证是否同步返回结果、上游在额度不足或限流时的错误文本，以及网关对 `structuredContent` 的包装方式。错误映射和响应解析已按 MCP 常见返回结构做了保守处理。
