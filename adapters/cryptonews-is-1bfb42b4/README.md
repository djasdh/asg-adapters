# cryptonews.is 适配器

适配器 ID：`cryptonews-is-1bfb42b4`

## 上游

- 服务：cryptonews.is，MCP Registry 名称 `is.cryptonews/news`，服务版本 `1.0.2`
- 地址：`https://mcp.cryptonews.is/mcp`，协议为远端 Streamable HTTP
- 数据范围：来自 1,000+ 来源的加密新闻、故事聚合、情绪与市场数据
- 本适配器只读调用 `get_brief` 和 `get_market`，不调用 `create_watch`、`delete_watch` 等写工具
- 无需安装上游程序，服务由 cryptonews.is 托管

## 对象与地址

网关按第一个 `@` 分发，`resolve` 收到的是 `@` 后的地址部分。对外完整引用如下：

| 对象类型 | 完整引用 | 上游调用 | 返回内容 |
| --- | --- | --- | --- |
| `news` | `cryptonews-is-1bfb42b4@news=daily` | `get_brief`，无参数 | 最新已完成日期的加密新闻日报，含摘要、收盘情绪和头条故事 |
| `crypto` | `cryptonews-is-1bfb42b4@crypto=market` | `get_market`，无参数 | 当前加密市场快照，含行情报价、头部币种、总市值及当前新闻中出现的币种 |

`daily` 与 `market` 是适配器定义的固定资源别名，不是上游故事 ID 或币种 ID。本适配器不猜测、不伪造上游 ID。

上游结果优先读取 `structuredContent`；没有时解析文本 `content` 中的 JSON。返回值必须是对象，否则视为上游响应格式错误。

## 凭据要求

- 上游需要账户认证。公开说明提供两种方式：使用账户页面的 API Key 作为 Bearer 头，或通过邮箱进行 OAuth 2.1 登录。
- `gateway.yaml` 按 API Key 方式配置，读取环境变量 `CRYPTONEWS_IS_AUTHORIZATION`。该变量应填写完整请求头值，例如 `Bearer <API_KEY>`，不要只写 Key 本身。
- 示例配置不包含实际密钥，部署时自行注入：
  ```bash
  export CRYPTONEWS_IS_AUTHORIZATION='Bearer <API_KEY>'
  ```
- 如果使用 OAuth，需要由网关或运行环境完成 OAuth 流程并注入有效的 `Authorization` 头；本适配器不实现 OAuth 登录流程。
- `get_brief` 与 `get_market` 在所有套餐中均可用。公开说明给出的免费套餐限制为每天 100 次调用、每分钟 10 次；实际限制以上游为准。

## 部署方式

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入网关适配器目录，或按网关要求加载对应扩展。
2. 设置 `CRYPTONEWS_IS_AUTHORIZATION`。
3. 启动或重载网关。适配器只使用内置的 `ctx.mcp.call`，不需要 npm 依赖、构建步骤或额外的上游工具发现。

调用链固定在实现内部：`news=daily` 直接调用 `get_brief`，`crypto=market` 直接调用 `get_market`。已知引用可冷启动读取，不依赖之前的搜索、工具列表或会话状态。

## 未提供的搜索能力

未声明 `search` 引擎。上游的 `search_stories` 仅限 Pro 套餐，且当前证据没有给出其完整入参和返回结构；为避免猜测接口，本适配器不提供全文搜索。

## 错误处理

- `OBJECT_INVALID_REF`：地址不是 `news=daily` 或 `crypto=market`
- `OBJECT_AUTH_REQUIRED`：上游返回未授权、禁止访问、OAuth 或 API Key 相关错误
- `OBJECT_UPSTREAM_ERROR`：网络失败、上游工具错误、响应为空、非 JSON 或不是对象

## 未实测说明

当前没有 cryptonews.is 凭据，因此未对本适配器进行线上实测。工具绑定和无参数调用依据公开工具说明编写；完整输入 Schema 未包含在给定证据中，所以没有扩展币种、单篇故事、分页等未经查证的定位能力。若上游实际要求额外参数或调整认证错误文本，需要按真实响应校正。
