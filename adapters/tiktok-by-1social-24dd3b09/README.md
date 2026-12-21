# TikTok by 1Social 适配器

## 上游与地址

- 上游：TikTok by 1Social（注册表标识 `dev.1social/tiktok`），仓库 `sultanlive/1social-mcp`，所据修订 `9b9bed23e0b038a99d4264fe8e0f36d5b2809855`。
- 地址：`https://mcp.1social.dev/mcp/tiktok`，远端 Streamable HTTP，无 npm 包或本地启动命令。

## 对象与读取方式

- `channel=<channelId>`：调用原生工具 `list_accounts`，在 `accounts`、`channels` 或 `items` 数组中按 `id`、`channelId`、`channel_id`、`accountId` 或 `account_id` 匹配频道并返回原始账号记录。频道 ID 应取该工具的实际返回值。
- `post=<postId>`：调用原生工具 `list_posts`，参数为 `{ postId }`，再按 `post` 字段、顶层记录或 `posts`、`items`、`results` 数组定位帖子并返回原始记录。帖子 ID 应取 `list_posts` 的实际返回值。
- 仅实现上述两个只读对象。未提供搜索、集合翻页、媒体、视频、短帖表单或线程对象，因为节选未证明这些资源可通过已知 ID 独立读取。未调用任何发布、修改、取消、删除或重试工具。

## 凭据要求

- 上游采用 OAuth 2.1、PKCE 与动态客户端注册，没有可粘贴的静态 API Key。需要 1Social 账号，并在浏览器中为待发布的社交网络完成账号连接；之后客户端还需完成 1Social 的 OAuth 授权。
- `gateway.yaml` 因此没有添加伪造的 `Authorization` 头。部署网关必须支持该远端 MCP 的 OAuth 流程，或由已获授权的 MCP 会话代理调用；否则上游会因未授权而失败，适配器会尽可能将此类错误标记为 `OBJECT_AUTH_REQUIRED`。
- 未在配置中写入任何实际凭据。

## 部署

将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 按平台要求加载即可。网关把 `list_accounts` 和 `list_posts` 分别绑定为独立实例，且均未暴露为搜索源。示例地址中的 `YOUR_CHANNEL_ID`、`YOUR_POST_ID` 只是占位符，不是上游真实 ID。

## 未实测情况

- 编写时没有可用的已授权 1Social 会话，未对远端工具执行真实调用，也未验证 OAuth 在目标网关中的接入方式。
- 上游响应字段的精确命名与嵌套结构未在节选中给出；实现依据 README 对工具名称、`postId` 参数和“频道 ID 来自 `list_accounts`”的说明做了兼容性解析。若实际响应结构不同，可能需要按真实返回调整解析逻辑。
- 错误分类基于常见错误文本；上游若返回不同的未授权或不存在提示，错误码可能落入通用上游错误，但不会把失败响应当作有效对象返回。
- 示例 ID 为占位符；只有使用 `list_accounts` 或 `list_posts` 返回的真实 ID 才能成功解析。
