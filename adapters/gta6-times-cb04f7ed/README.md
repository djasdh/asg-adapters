# GTA6 Times 适配器

适配器 ID 为 `gta6-times-cb04f7ed`，对应上游 MCP 服务 **GTA6 Times**（注册名 `com.gta6times/gta6times`，上游版本 `1.2.0`）。上游地址是 `https://gta6times.com/mcp`，采用 Streamable HTTP，只读。该服务提供 GTA 6 的发售解锁时间、各国家或市场售价、已确认与报道中的事实、官方预告片及带来源的最新报道。

## 对象能力

- `gta6-times-cb04f7ed@news=latest`：读取当前最新一篇报道。也可以使用最新报道列表生成的 slug 地址，例如 `gta6-times-cb04f7ed@news=<slug>`。
- `gta6-times-cb04f7ed@news_feed=latest`：读取当前最新报道列表，每行都是可独立解析的 `news` 引用。
- `gta6-times-cb04f7ed@price=US`：按两位国家或地区代码读取对应市场售价；实现先调用 `list_markets` 校验并映射市场，再调用 `get_price`。
- 搜索能力 `gateway.search:gta6-times-cb04f7ed` 在当前最新报道中按关键词筛选，只返回可解析的 `news` 引用。它不是全站搜索，也不搜索历史新闻或价格。

## 部署

将 `asg-extension.json` 和 `index.mjs` 放入 ASG 扩展目录，并把 `gateway.yaml` 片段合并到网关配置。该片段为 `get_latest_news`、`list_markets`、`get_price` 各绑定一个独立 MCP 实例，全部标记为 `adapter_only`。传输方式为远程 HTTP，不需要启动本地进程。

## 凭据要求

根据上游文档，端点无需登录、无需 API Key，`gateway.yaml` 中未配置认证头或环境变量。这里不包含任何实际凭据。如果上游以后增加限流或认证，适配器会把上游错误文本中可识别的 401/403 或未授权信息映射为 `OBJECT_AUTH_REQUIRED`，其他上游错误映射为 `OBJECT_UPSTREAM_ERROR`。

## 未实测与已知限制

- 未在真实端点上执行或验证本适配器；以下实现依据任务节选中的 README 和工具说明。
- 节选没有提供各工具的输入、输出 JSON Schema。`get_latest_news` 和 `list_markets` 以空参数调用；`get_price` 使用 `{country: ...}`，市场及报道字段名做了容错解析。这些参数名和字段名尚未实测，若线上实际 Schema 不同需按真实 Schema 调整。
- `news` 只能从 `get_latest_news` 当前返回的报道中解析，`latest` 指向当前第一条；不能读取不在最新列表中的历史文章。
- 报道 slug 优先取 URL 路径最后一段，其次取上游 `id` 或 `slug`，最后才由标题生成；若上游没有稳定 ID，旧报道引用可能在列表轮换后失效。
- 搜索仅覆盖当前最新报道，不调用全站搜索工具，也不承诺覆盖全部历史内容。
