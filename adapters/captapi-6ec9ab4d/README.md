# Captapi 单源适配器

## 上游与地址

- 适配器 ID：`captapi-6ec9ab4d`
- 上游：Captapi 托管 MCP 服务
- 地址：`https://api.captapi.com/mcp`
- 传输：Streamable HTTP，无状态
- 上游版本：`0.7.2`

## 已封装对象

| 对象类型 | 上游工具 | 说明 |
| --- | --- | --- |
| `profile` | `instagram_profile` | Instagram 公开主页资料 |
| `transcript` | `youtube_transcript` | YouTube 公开视频转录文本 |
| `comment` | `tiktok_comments` | TikTok 公开视频的评论线程；单条评论没有独立地址，内嵌在 `data` 中 |

示例地址：

- `captapi-6ec9ab4d@profile=instagram:instagram`
- `captapi-6ec9ab4d@transcript=youtube:dQw4w9WgXcQ`
- `captapi-6ec9ab4d@comment=tiktok:https://www.tiktok.com/@bellapoarch/video/6862153058223197445`

未封装 `post`：材料只说明了工具命名规则，没有给出可确认的帖子工具名及参数 Schema，因此不猜测接口。也未提供搜索能力，因为材料未给出具体搜索工具名和参数格式。

## 部署

`gateway.yaml` 为三个原生工具分别绑定一个 `mcp` 实例，并全部加入 `captapi-6ec9ab4d` 的 `mcp_sources`。传输使用远端 HTTP，不依赖本地 npm 包或会话状态。

## 凭据要求

所有数据读取都需要有效的 Captapi API Key，新账户注册并验证邮箱后有免费额度。没有可用的无凭据数据示例；无密钥时上游仅允许 `initialize` 和 `tools/list`，实际 `tools/call` 会失败。

网关会把 `Authorization` 头的值按原样替换为环境变量内容，因此请设置：

```bash
export CAPTAPI_AUTHORIZATION="Bearer capt_live_你的密钥"
```

注意这里的环境变量值必须包含 `Bearer ` 前缀，不能只填密钥本身。不要将真实密钥写入仓库或共享配置。缺少密钥或密钥无效时，适配器抛出 `OBJECT_AUTH_REQUIRED`；额度不足或限流时抛出 `OBJECT_UNAVAILABLE`。

## 未实测说明

本适配器依据给定仓库文档和源码节选编写，未在真实 Captapi 账户上实测。三个上游工具名来自文档中的明确示例；调用参数使用文档说明的 `url` 参数约定，并传入公开页面 URL。上游具体返回结构和参数约束可能随版本变化，如遇调用失败请以实际 `tools/list` 返回的 Schema 为准调整。

适配器只执行读取操作，不调用账户、写入或扣费以外的管理接口。
