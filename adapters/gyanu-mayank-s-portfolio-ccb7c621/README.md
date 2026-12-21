# Gyanu Mayank 作品集适配器

## 上游

- 项目：`gyanu2507/portfolio-gyanu`
- 站点：https://portfolio-gyanu.vercel.app/
- MCP 地址：https://portfolio-gyanu.vercel.app/api/mcp
- 协议：MCP Streamable HTTP，只读、无状态、仅接受 POST
- 上游说明：工具返回 `lib/profile.json` 中的个人资料，并额外从 GitHub 读取已合并的公开 Pull Request，结果缓存约五分钟

## 提供对象

- `portfolio`：`gyanu-mayank-s-portfolio-ccb7c621@portfolio=main`，读取完整公开作品集资料
- `project`：`gyanu-mayank-s-portfolio-ccb7c621@project=<slug>`，从作品集项目列表中按 slug 定位单个项目
- `pull-request`：`gyanu-mayank-s-portfolio-ccb7c621@pull-request=<number>`，从最近已合并 Pull Request 列表中按编号定位

项目对象地址中的 slug 由上游项目的 `slug`、`id`、`name` 或 `title` 规范化得到。Pull Request 编号来自上游条目的 `number`、`prNumber`、`pr_number` 或链接末尾数字。

## 搜索

扩展提供本地关键词搜索引擎 `gateway.search:gyanu-mayank-s-portfolio-ccb7c621`。搜索时读取作品集和最近已合并 Pull Request，将资料、项目和 PR 转成文本索引，再按关键词匹配并返回对应对象引用。搜索不会调用任何写工具，也不依赖先前的搜索或会话。

## 配置与部署

将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 扩展加载目录，并确保网关能访问上游 HTTPS 地址。`gateway.yaml` 中为两个上游工具分别绑定 `gyanu_portfolio` 和 `gyanu_recent_prs`，且均设置为 `adapter_only: true`，由扩展内部调用。

本适配器不需要任何凭据，也没有配置任何密钥环境变量。上游站点说明其服务端可选读取 `GITHUB_TOKEN` 以缓解 GitHub 限流，但这是上游部署方的配置，不是本适配器所需。

## 未实测与限制

- 本次交付未对线上 MCP 端点进行实际网络调用验证。
- 上游工具名、参数和返回字段需以线上实际服务为准；当前分别绑定 `get_portfolio` 与 `get_recent_prs`。若上游工具名或字段发生变化，应同步调整 `gateway.yaml` 和 `index.mjs` 中的工具常量。
- Pull Request 对象只覆盖上游最近合并列表中的条目；如果列表未包含某个历史 PR，该引用会返回 `OBJECT_NOT_FOUND`。
- 项目对象依赖作品集返回的项目数组；如果资料中的字段结构改变，可能需要调整数组识别规则。
- 搜索为适配器内的简单关键词匹配，不具备语义检索能力；空查询会返回错误结果。
