# Messagio 只读预览适配器（messagio-ef7004fa）

## 上游与地址

- 上游：Messagio（autopus-ai/messagio-mcp），托管 MCP 端点为 `https://api.messag.io/v2/mcp`，npm 包为 `@messagio/mcp@0.2.0`，本地命令 `messagio-mcp`。
- 适配器只使用上游只读工具 `preview_message`：按权威策略预览一条 SMS/LMS/MMS/AUTO 消息组合，返回最终正文、广告标识、价格与合规告警等预览结果。不会调用 `send_message`、群发、媒体创建、管理或任何写操作。
- 对象地址：`messagio-ef7004fa@email=<base64url(composition JSON)>`。其中 base64url 解码后必须是 JSON 对象，即上游 `preview_message` 的 composition 输入；适配器原样传给上游，不猜测或改写字段。
- 示例 `messagio-ef7004fa@email=e30` 解码为 `{}`，仅用于演示地址编码格式；实际预览需要符合 Messagio composition Schema 的完整对象，空对象预计会被上游校验拒绝。

## 部署与凭据

- 需要 Node.js >= 22.13.0。网关按 `gateway.yaml` 通过 `npx -y -p @messagio/mcp@0.2.0 messagio-mcp` 启动本地 stdio 上游。
- 必须设置环境变量 `MESSAGIO_CUSTOMER_API_KEY`，值为 Messagio 控制台“开发者 → API 密钥”创建的 `<key_id>.<secret>`。网关配置中只保存 `env:MESSAGIO_CUSTOMER_API_KEY` 占位，不包含实际凭据。
- 只开启 `MSGMCP_MCP_NETWORK_ENABLED`，未开启发送（`MSGMCP_MCP_SEND_ENABLED`）或管理（`MSGMCP_MCP_MANAGEMENT_ENABLED`）。缺少有效密钥或网络未启用时，适配器会以 `OBJECT_AUTH_REQUIRED` 报错。
- Messagio 未提供可匿名读取的公开数据，因此没有无凭据即可成功的示例。

## 覆盖范围与未实测说明

- 仅声明 `email` 对象，用于承载只读消息预览结果；未实现 `form`、`workflow`、`workspace` 对象，因为现有材料未给出这些对象对应的工具名称、输入 Schema 或可独立寻址的读取接口，无法在不猜测上游接口的前提下可靠实现。
- 未提供搜索能力：材料中没有可验证的只读搜索工具。
- 未连接真实 Messagio 服务实测；响应解析同时兼容 `structuredContent` 与 JSON 文本 `content`，字段以 `additionalProperties` 透传，未编造上游返回字段。上游认证错误映射为 `OBJECT_AUTH_REQUIRED`，其他上游失败映射为 `OBJECT_UNAVAILABLE`，无法解码的地址映射为 `OBJECT_INVALID_REF`。
