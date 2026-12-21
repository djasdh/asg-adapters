# YouTube & TikTok 创作者邮箱查找适配器

适配器 ID：`youtube-tiktok-creator-email-finder-71fbd533`

## 上游

- 名称：YouTube & TikTok Creator Email Finder (via Apify MCP)
- 仓库：`ZAKRIAZ/youtube-channel-email-scraper`（修订 `7ad843a12996fb3b1b95884bb83984695825376c`）
- Actor：`flash_scraper/creator-leads-scraper`
- MCP 地址（固定）：`https://mcp.apify.com?tools=flash_scraper/creator-leads-scraper`
- 传输：远端 Streamable HTTP
- 网关绑定：`gateway.yaml` 中的 `creator_leads`，原生工具名按 Apify MCP 的 actor 全名 `--` 连接约定填为 `flash_scraper--creator-leads-scraper`

该 actor 按频道或关键词抓取创作者线索行，每行包含 handle、公开邮箱、邮箱校验状态、粉丝数、邮箱来源、命中关键词等字段。运行发生在用户自己的 Apify 账户上，费用按 actor 定价计入该账户。

## 对象与地址

只声明 `profile` 类型，因为上游只按频道/关键词返回创作者行；邮箱和粉丝数是行内字段，没有可按邮箱或粉丝列表独立查址的上游接口，故不伪装成独立对象。

- 地址格式：`youtube-tiktok-creator-email-finder-71fbd533@profile=<频道handle>`
- 实际示例：`youtube-tiktok-creator-email-finder-71fbd533@profile=LinusTechTips`
- 冷启动解析：对 handle（可带或不带 `@`，也接受完整频道 URL 或 `UC…` 频道 ID）调用 actor 的 `channels` 输入，`maxCreators=1`，从返回行生成 `profile`。零行返回 `OBJECT_NOT_FOUND`；凭据问题返回 `OBJECT_AUTH_REQUIRED`；地址格式问题返回 `OBJECT_INVALID_REF`。
- 数据：保留上游返回的整行，不编造字段。

## 搜索

入口导出 `gateway.search:youtube-tiktok-creator-email-finder-71fbd533` 引擎。它把查询词传给 actor 的 `searchKeywords`，把 `options.recallLimit` 限制到 1–300 后作为 `maxCreators`，将每个返回行映射为 `profile` 引用和单行摘要（handle、公开邮箱及状态、粉丝数、命中关键词）。零结果不算错误；上游失败返回 `{ok:false, ...}`。

## 部署

把 `asg-extension.json`、`index.mjs` 与本 `README.md` 作为扩展文件部署，并把 `gateway.yaml` 片段合并到网关配置。上游只有一个原生工具，解析与搜索共用 `creator_leads` 实例。`timeout_ms` 设为 600000，因为 actor 启动和抓取可能耗时较长。

## 凭据要求

必须提供自己的 Apify API token（Apify Console → Settings → API & Integrations）。本适配器不接受无凭据读取，也没有公开免登录示例。

`gateway.yaml` 使用占位符：

```yaml
Authorization: "env:APIFY_AUTHORIZATION"
```

请把环境变量 `APIFY_AUTHORIZATION` 设为带 Bearer 前缀的完整头部值：

```text
Bearer <你的 Apify API token>
```

不要将真实 token 写入仓库、README 或配置。若你的网关会自动为 `env:` 值补 `Bearer `，则改放纯 token 并相应调整上游要求的头部格式。

## 未实测说明

- 本次仅依据提供的服务清单、MCP 地址和仓库 README 实现，没有真实 Apify token，未对 `mcp.apify.com` 做在线调用验证。
- 工具名 `flash_scraper--creator-leads-scraper` 是按 Apify MCP 的命名约定填写；若该服务当前版本命名不同，只需改 `gateway.yaml` 的 `tool` 字段，调用名 `creator_leads` 不变。
- 响应解析兼容 `structuredContent`、MCP 文本中的 JSON 数组，以及 `items`/`data`/`results`/`rows` 包装；Apify 实际返回包装可能随版本变化。
- 关键词搜索和频道查找都会实际启动 actor 并产生费用；`recallLimit` 越大，请求的创作者数越多。
- 未实现按邮箱反向查找或独立 follower 列表，因为上游证据没有提供此类接口。
