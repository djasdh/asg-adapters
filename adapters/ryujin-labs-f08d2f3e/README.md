# Ryujin Labs 适配器

## 上游与地址

- 上游：Ryujin Labs MCP，仓库 `ryujingroup/ryujin-labs-mcp`，服务标识 `org.ryujinlabs/mcp`。
- 地址：`https://www.ryujinlabs.org/api/mcp`，远端 Streamable HTTP。
- 适配器 ID：`ryujin-labs-f08d2f3e`。
- 访问方式：只读 MCP，无写操作；文档称公开数据无需账号或 API Key。

## 对象与引用

- `ryujin-labs-f08d2f3e@event=upcoming`：调用 `upcoming_events`，返回近期活动的聚合数据。
- `ryujin-labs-f08d2f3e@news=latest`：调用 `latest_news`，返回最新创始人新闻的聚合数据。

两个对象都是固定聚合视图，不伪造单条活动或新闻的独立 ID。上游若将数据包装为数组，适配器会放入 `data.items`；若为对象则保持原样。

## 部署配置

`gateway.yaml` 将 `upcoming_events` 与 `latest_news` 分别绑定为独立的 MCP 实例，均指向上述公开地址，超时为 30 秒。无需本地进程，也不需要密钥配置。

## 未实现与未实测说明

- 证据只提供了工具名称和用途，没有给出 `get_event`、新闻单条读取或用户资料工具的输入输出 Schema。因此未实现单条活动、单条新闻或 `user` 对象，以免猜测端点或伪造引用。
- 文档提到的 `agent_feed`、`agent_act` 需要成员令牌，且不属于已验证的公开只读对象范围，本适配器未接入。
- 本适配器未进行真实联网实测；实现假设 `upcoming_events` 和 `latest_news` 可无参数调用，并优先读取 `structuredContent`，否则解析首个文本内容中的 JSON。若线上参数要求或响应结构变化，需要按实际 Schema 调整。
