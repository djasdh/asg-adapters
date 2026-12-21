# Telegram 公开频道消息适配器

## 上游

- 适配器 ID：`telegram-public-channel-messages-5a02b814`
- 上游 MCP：`app.datatoll/telegram-public-channel`（DataToll，仓库 `ByKite/datatoll-mcp`）
- 页面：https://datatoll.app/
- 远端 MCP：https://datatoll.app/mcp
- 单工具 npm 包：`telegram-public-channel-mcp@0.1.1`
- 原生工具：`extract_telegram_channel_intel`

该工具读取 Telegram 公开频道的近期公开帖子，节选说明单次免费调用最多返回 20 条，包含时间、浏览量、反应和链接等公开信息。

## 对象与地址

只声明 `channel` 对象：

```text
telegram-public-channel-messages-5a02b814@channel=telegram
```

频道对象会返回 `data.messages`，其中是上游该次调用返回的近期消息原始记录。消息没有单独声明为可寻址对象，因为节选未提供按单条消息 ID 查询或历史分页的接口；若把近期消息伪装成稳定消息 ref，消息滚出最近 20 条后将无法冷启动读取。因此消息作为频道对象的行内数据返回，不生成可能失效的引用。

## 部署与网关

网关片段按 `telegram_public_channel_extract_5a02b814` 单独绑定 `extract_telegram_channel_intel`，扩展 `telegram-public-channel-messages-5a02b814` 只引用这一个 MCP 源。默认启动方式为：

```text
npx -y telegram-public-channel-mcp@0.1.1
```

需要 Node.js 20 或更高版本，并允许 `npx` 访问 npm 仓库。若部署环境更适合远端 Streamable HTTP，可将该 source 的 `transport` 换成：

```yaml
transport:
  type: http
  url: "https://datatoll.app/mcp"
```

远端地址与 npm 包均来自给定注册信息，不需要 API Key、账号或 Cookie。

## 凭据要求

无需凭据即可访问公开频道。私有频道、需要加入的频道、被限制的频道或不存在/无效的用户名无法通过此适配器读取；上游报错会按错误文本映射为 `OBJECT_NOT_FOUND`、`UPSTREAM_RATE_LIMITED` 或 `UPSTREAM_ERROR`。

DataToll 说明免费 MCP 与 REST 共用限额：每个 IP 每滚动 24 小时 20 次调用、每分钟 8 次，全球每滚动 24 小时 500 次。一次频道读取消耗一次调用，因此不要对同一频道高频轮询。

## 未实测说明

本适配器按节选给出的工具名、npm 包、远端地址和配额说明编写，未在真实服务上执行联调。节选未包含 `extract_telegram_channel_intel` 的完整输入 Schema 与响应样例，因此实现作了以下兼容，接入前应使用上游 `tools/list` 和一次真实调用核对：

- 以 `{ channel: "@用户名" }` 调用上游，用户名来自 ref `channel=<username>`；
- 同时读取 MCP `structuredContent` 或文本 JSON；
- 从 `messages`、`posts`、`items`、`records`、`results`、`entries`、`data`、`result`、`channel` 等常见字段中定位消息数组；
- 原样保留消息对象，不猜测或改写其中的消息字段。

若真实 Schema 的频道参数名不是 `channel`，或消息数组字段不在上述范围，需要按实测结果调整 `callChannel` 的参数和 `ROW_KEYS`。
