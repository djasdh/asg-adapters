# Event Escapes 适配器

## 上游与地址

- 上游：Event Escapes MCP Server（`com.eventescapes/event-escapes`，版本 `1.6.2`）。
- MCP 地址：`https://mcp.eventescapes.com/mcp`，传输方式为 Streamable HTTP。
- 适配器 ID：`event-escapes-799a9e83`。
- 上游说明称搜索工具无需密钥；本适配器使用的 `get_event_details` 为只读读取工具。

## 部署

将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 中的片段部署到 ASG。网关把 `event_escapes_get_event_details` 绑定到上游原生工具 `get_event_details`，适配器只通过 `ctx.mcp.call` 调用该绑定。

当前仅声明 `event` 对象。地址格式：

```text
event-escapes-799a9e83@event=<idOrSlug>
```

`<idOrSlug>` 支持上游文档所示的 UUID 活动 ID，以及小写字母、数字和连字符组成的活动 slug。上游返回的活动详情对象会作为 `data` 返回。

## 凭据要求

读取活动详情不需要配置凭据。若上游日后要求认证，适配器会把带有未授权、禁止访问、401 或 403 语义的工具错误转换为 `OBJECT_AUTH_REQUIRED`；此时需在 `gateway.yaml` 的传输配置中通过环境变量占位补充认证头，仓库中不包含任何实际凭据。

## 未实测与能力边界

- 未对线上上游进行实际调用验证。工具名、`idOrSlug` 参数及活动字段来自所给仓库说明和示例；示例中的活动 ID 来自上游 README 的“示意值”，不保证当前可查到对应活动。
- 上游 README 未提供 MCP 工具的参数 Schema，因此没有声明搜索能力，避免猜测查询参数。
- 未声明 `package` 对象：文档只有 `search_packages`，没有可按稳定 ID 或 slug 直接冷启动读取的详情工具。
- 未声明 `venue` 对象：文档没有独立的场馆详情工具或稳定的场馆标识；场馆信息属于活动详情，不能据此可靠构造独立场馆引用。

## 错误处理

- 地址格式错误：`OBJECT_INVALID_REF`。
- 上游明确表示未找到：`OBJECT_NOT_FOUND`。
- 上游要求认证：`OBJECT_AUTH_REQUIRED`。
- 上游工具错误、调用异常或响应缺少可识别活动数据：`UPSTREAM_ERROR` 或 `UPSTREAM_INVALID_RESPONSE`。
