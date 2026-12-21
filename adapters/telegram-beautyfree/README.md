# Telegram（beautyfree）ASG 单源适配器

## 上游与范围

- 上游仓库：`beautyfree/mcp-telegram`，固定修订 `f61b257a89b21a1f42a98bbefcbf7a24a83a53d8`。
- 发布包：npm `mcp-telegram@3.0.0`，要求 Node.js `>=20`。
- 传输方式：本地 stdio。适配器仅调用只读工具 `list_dialogs`、`list_messages`。
- 平台身份保留为 Telegram；适配器身份为 `telegram-beautyfree`。
- 不提供公网 HTTP 地址。对象通过 ASG 引用寻址，由 ASG 网关加载本扩展后解析。

## 对象与地址

| 对象 | 地址格式 | 示例 | 说明 |
| --- | --- | --- | --- |
| `dialog` | `telegram-beautyfree@dialog=<peer>` | `telegram-beautyfree@dialog=me` | `<peer>` 可为数值会话 ID、`@username` 或文档支持的 `me`。 |
| `message` | `telegram-beautyfree@message=<peer>:<messageId>` | `telegram-beautyfree@message=me:1` | 先定位会话最近消息，再按消息 ID 取单条记录；`message` 结果附带所属 `dialog` 链接。 |

示例地址仅展示可解析的格式；对象是否存在取决于当前登录账号的数据。

## 部署

将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 交由 ASG 扩展与网关配置使用。网关为每个原生工具单独启动一个 `npx -y mcp-telegram@3.0.0` 进程，并设置 30 秒超时。实际部署时按所用 ASG 版本的扩展装载方式放置文件，并合并 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段。

## 凭据与会话要求

- 必须提供 `TELEGRAM_API_ID`、`TELEGRAM_API_HASH` 两个环境变量，值来自 <https://my.telegram.org/apps>。网关配置只使用 `env:` 占位，不包含实际密钥。
- 这是 Telegram 用户账号的 MTProto 接入，不是机器人公开接口。除 API 凭据外，还必须先在 `~/.telegram-agent/` 中准备好已登录会话。
- 上游首次运行可能打开浏览器进行登录。适配器没有暴露 `login`、发送、编辑、删除等写操作或登录工具，因此应在接入前通过上游客户端完成登录；无可用会话时工具调用会失败，适配器会将上游错误文本中可识别的认证问题标记为 `OBJECT_AUTH_REQUIRED`。
- Telegram 用户会话数据均需登录，没有无凭据可读取的公开动态数据，也没有可用的免凭据实际示例。

## 实现说明与限制

- 上游返回值优先读取 `structuredContent`，否则解析首个文本内容中的 JSON。会话数组读取 `dialogs` 或 `items`，消息数组读取 `messages` 或 `items`，也接受顶层数组。
- `dialog` 先查询最近 100 个非归档会话，再查询最近 100 个归档会话；`message` 只查询指定会话最近 100 条消息。超出范围的旧对象会返回 `OBJECT_NOT_FOUND`，因此存在“对象实际存在但未查到”的可能。
- 当前节选没有给出全局搜索工具及完整返回 Schema，因此未声明搜索能力，也未添加集合对象；所有引用都来自真实列表记录或调用方持有的真实 peer 与消息 ID。
- 未暴露任何写操作。会话定位兼容数值 ID、用户名和 `me`，具体取决于上游列表记录中是否带有对应字段。
- 网关会为两个工具分别启动上游进程，两个进程共享 `~/.telegram-agent/` 会话目录；并发使用同一会话时的锁竞争或冲突未验证。

## 未实测情况

- 未使用真实 Telegram 账号、API 凭据或已有会话进行端到端实测，也未验证 npm 包在目标环境中的实际下载与启动。
- 未验证上游实际返回字段是否稳定包含 `id`、`peer`、`username`、`entity.id` 等字段；代码按常见结构兼容读取，但以真实响应为准。
- 未验证无头环境中的浏览器登录流程；由于适配器不暴露登录工具，建议预先准备好会话。
- 未实现全局消息搜索、历史翻页和完整会话同步，相关能力需在获得对应上游工具 Schema 后再补充。
