# 阿布扎比房产成交（ADREC）

适配器 `abu-dhabi-property-transactions-apif-60b74566` 只读访问 Apify MCP 上的 Daemon Data Actor `data_daemon/abu-dhabi-property-transactions`，该 Actor 提供 2019 年以来阿布扎比 ADREC 房产成交数据。

## 上游与地址

- MCP 地址：`https://mcp.apify.com/?tools=data_daemon/abu-dhabi-property-transactions`
- 传输方式：Streamable HTTP
- 网关绑定的原生工具名：`data_daemon--abu-dhabi-property-transactions`
- 对象地址：`abu-dhabi-property-transactions-apif-60b74566@transactions=default`
- `transactions=default` 每次冷启动都会直接让 Actor 按默认输入运行，不依赖之前的搜索、列表或会话。
- 返回的对象类型为 `transactions`，`data.rows` 内嵌成交记录，`data.count` 为记录数。

## 凭据与计费

- 必须提供 Apify API Token，没有找到无凭据可读取的公开示例。
- 在 Apify Console 的 Integrations 页面创建 Token。
- 本仓库不保存任何实际凭据。部署时设置环境变量 `APIFY_AUTHORIZATION`，其值必须包含 `Bearer ` 前缀，例如 `Bearer <APIFY_TOKEN>`；网关会将该变量原样放入 `Authorization` 请求头。
- 未提供或无效的 Token 会以 `OBJECT_AUTH_REQUIRED` 报错，其他上游失败以 `OBJECT_UPSTREAM_ERROR` 报错，缺失或未知地址以 `OBJECT_INVALID_REF` 报错。
- Actor 运行可能按 Apify 的规则计费，应从 Apify 账户侧设置消费上限并控制运行频率。适配器只调用该 Actor 工具，不调用任何写操作或运行管理工具。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 交给 ASG 作为扩展加载，入口为 `index.mjs`，无需安装依赖。
2. 将 `gateway.yaml` 片段合并到网关配置。远端工具通过 HTTP 连接 `mcp.apify.com`，超时为 180 秒。
3. 在网关进程中设置 `APIFY_AUTHORIZATION`，然后使用上面的对象地址调用 `resolve`。

```yaml
# 环境变量由部署系统注入，不要写入配置文件
APIFY_AUTHORIZATION: "Bearer <APIFY_TOKEN>"
```

## 能力边界与未实测事项

- 材料只说明了 Actor 的数据范围和 MCP 地址，没有给出 Actor 输入 Schema、单条成交的稳定主键或输出字段样例。因此适配器不提供按项目、区域、日期等条件的搜索，也不把行内记录伪造成可直接 `fetch` 的独立交易引用。
- 目前只实现默认批次读取，不实现分页；默认返回多少条、是否包含全部历史数据由 Actor 自身决定。
- `data_daemon--abu-dhabi-property-transactions` 是按 Apify MCP 的 Actor 工具命名规则绑定的原生工具名，未用真实 Token 连接远程服务验证。
- 解析逻辑支持 MCP 的 `structuredContent` 或文本 JSON，并在结果为数组或 `{ items: [...] }`、`{ rows: [...] }` 时提取成交记录。若实际工具名、默认输入要求或响应包装与上述假设不同，适配器会明确报错，不会返回伪造数据。
- 因缺少可用凭据，本适配器没有对真实上游执行端到端实测；以上地址和工具行为应以部署时的 Apify MCP 实际响应为准。
