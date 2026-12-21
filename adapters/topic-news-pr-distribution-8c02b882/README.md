# Topic News PR Distribution 适配器

## 上游
- 来源：`io.github.1biz/topic-news`（Topic News PR Distribution，仓库 `1biz/Top-PR`）。
- MCP 地址：`https://www.topicnews.cn/wp-json/topicnews/mcp`，远端 Streamable HTTP。
- 适配器只读，仅通过 `ctx.mcp.call` 调用已绑定的 `news` 与 `pull-request` 工具，不执行发布、提交或其他写操作。

## 对象
- `news`：`topic-news-pr-distribution-8c02b882@news=<数字ID>`，冷启动时调用上游 `news` 工具读取。
- `pull-request`：`topic-news-pr-distribution-8c02b882@pull-request=<数字ID>`，冷启动时调用上游 `pull-request` 工具读取。
- 未提供搜索能力：材料未给出可验证的搜索工具或查询参数，因此不注册搜索引擎。

## 部署
1. 将 `asg-extension.json` 与 `index.mjs` 放入扩展目录。
2. 将 `gateway.yaml` 片段合并到网关配置，确保两个 MCP 源与扩展之间的引用一致。
3. 网关注册扩展后，可直接用对象引用调用 `resolve`。

## 凭据要求
- 上游登记为远端 HTTP 地址，材料未要求认证，当前配置未添加任何凭据或请求头。
- 若实际服务要求令牌，应在网关配置中使用 `env:变量名` 注入，不得写入仓库；当前未配置未知密钥。

## 未实测情况
- 本任务只提供了注册信息和 README 节选，未提供工具入参 Schema，也未在运行环境中发起真实调用。
- 工具名取自材料中的对象标识 `news` 与 `pull-request`；当前实现按 `{ id: 数字 }` 传参，并假设返回对象或 `data.item`。
- 若线上工具的参数名、响应包装或对象 ID 类型不同，需要依据真实 Schema 与实测响应调整；在此之前不能保证线上读取成功。
- 尚未验证认证要求、速率限制、分页或任何关联关系，因此未生成 `links`、集合翻页或搜索入口。
