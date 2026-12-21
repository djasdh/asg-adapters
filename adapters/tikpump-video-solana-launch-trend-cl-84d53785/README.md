# tikpump.video Solana 发布与趋势短片适配器

## 业务范围

本适配器只对外提供一个可验证的业务对象：`feed`。它读取 tikpump.video 的免费实时 9:16 垂直信息流快照，内容为进行中的 Solana 发布与 AI 趋势短片。每次读取返回一个实时信息流业务对象，不依赖先前的搜索、工具列表或会话。

未提供搜索能力，因此 `provides` 为空数组，也没有声明 `search_engines`。

## 业务输入

唯一支持的地址形式：

- `tikpump-video-solana-launch-trend-cl-84d53785@feed=live`

调用方直接使用完整 `ref` 即可冷启动读取。没有可用的分集、语言、搜索词或其他业务参数；其他地址会返回 `OBJECT_INVALID_REF`。

## 业务输出

成功时返回：

```json
{
  "type": "feed",
  "data": {}
}
```

`data` 是上游 `tikpump_feed_live` 返回的 JSON 对象，字段保持上游原样。实现不伪造条目 ID，也不根据未文档化的字段预取或生成关联对象链接。

失败时抛出带错误码的异常：

- `OBJECT_INVALID_REF`：地址不是 `feed=live`。
- `OBJECT_AUTH_REQUIRED`：上游错误文本表明需要认证或支付，例如 HTTP 401、402、403 或 payment 提示。
- `OBJECT_READ_FAILED`：工具调用失败或上游返回 `isError`，但不属于认证/支付类别。
- `OBJECT_INVALID_RESPONSE`：上游没有返回对象形式的结构化内容，或文本内容无法解析为 JSON 对象。

## 上游工具与中间转换

仅绑定并调用以下上游 MCP 工具：

- `tikpump_feed_live`：免费实时信息流读取。

材料给出了工具名称、免费实时信息流用途以及远端 MCP 地址，但没有给出该工具的入参 Schema 与返回 Schema。因此实现只以空参数对象 `{}` 调用该工具，不传递任何猜测的字段；响应优先读取 `structuredContent`，否则读取 `content[0].text` 并按 JSON 解析，校验结果为非数组对象后原样放入 `data`。除错误分类、响应解析和对象类型包装外，不做其他中间转换。

材料还提到 `tikpump_trends_velocity`、`tikpump_clip_card`、`tikpump_launch_blink`，但它们分别涉及付费趋势速度、付费短片卡片或启动 Blink，且材料没有提供这些 MCP 工具的入参和返回 Schema，也没有说明如何在 `ctx.mcp.call` 只读调用中完成 x402 支付。因此本适配器未暴露这些能力，避免用猜测参数或空壳对象冒充数据。

## 部署

将四个源文件按平台扩展包格式部署，入口为 `index.mjs`。`gateway.yaml` 中的私有实例 `tikpump_feed_live` 使用远端 Streamable HTTP 传输，地址为：

- `https://tikpump.video/mcp`

该实例标记为 `adapter_only: true`，只供本扩展调用，不能作为通用搜索源直接暴露。`extensions` 的键严格使用 manifest 中的 `adapterId`，`mcp_sources` 只包含上述私有实例。

## 凭据要求

- 免费实时信息流读取在文档中无需 API Key、无需登录，`gateway.yaml` 未配置认证头。
- 上游付费能力按项目说明需要 x402 v2 USDC（例如趋势速度 0.001 USDT/USDC 级别费用报价以项目文档为准）或预付 Holosol 额度，但本适配器未实现付费流程，也不内置任何实际凭据、私钥或会话令牌。
- 如需部署在需要认证的代理或镜像后面，应由网关或环境变量注入相应配置，不要写入源文件。

## 未实测情况

本次交付未向 `https://tikpump.video/mcp` 发起真实网络调用，也未在 ASG 0.6.2 网关中加载运行，因此以下内容未经实测：

- `tikpump_feed_live` 对空参数 `{}` 的实际接受情况。
- 上游实际返回的是 `structuredContent` 还是 `content[0].text`，以及 JSON 对象的具体字段。
- 免费实时信息流的实时可用性、限流行为和超时表现。
- 上游在认证或支付场景下返回的错误文本格式，错误分类仅按常见文本特征实现。

部署后应首先用示例地址执行一次实际对象读取，确认上游返回结构与上述假设一致。
