# 日本法令与国会记录（e-Gov）适配器

## 上游与地址

- 适配器 ID：`japanese-law-diet-records-e-gov-c85e82bc`
- 上游仓库：`yabooung/jp-law-mcp`，名称 `Japanese Law & Diet Records (e-Gov)`
- 远端 MCP 地址：`https://jp-law-mcp.vercel.app/mcp`（Streamable HTTP，公开试验端点）
- 本地 npm 包：`jp-law-mcp@0.4.20261214`，可用 `npx -y jp-law-mcp@0.4.20261214` 通过 stdio 启动

## 对象与地址

- `japanese-law-diet-records-e-gov-c85e82bc@law=<法令名或略称>`：调用 `find_law`，定位法令并返回上游的法令信息。
- `japanese-law-diet-records-e-gov-c85e82bc@article=<法令名或略称>:<条号>`：先解析法令，再调用 `get_article` 读取条文；结果附带指向对应 `law` 对象的 `links.law`。
- `japanese-law-diet-records-e-gov-c85e82bc@citation=<法令引用文字>`：调用 `verify_citations`，返回上游对法令、条、项、号等引用是否存在的核对结果。

所有地址均可冷启动读取，不依赖之前的搜索、工具列表或会话。上游返回结构化内容时直接保留；仅返回文本时包装为 `{ "text": "..." }`，不会把工具错误当作对象。

## 部署

将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 合并到 ASG 0.6.2 网关。`gateway.yaml` 为 `find_law`、`get_article`、`verify_citations` 各建一个独立的 `mcp` source，全部指向远端 Streamable HTTP 端点，并放入扩展的 `mcp_sources`。远端部署不需要本地安装 Node.js。

## 凭据与限流

不需要凭据，配置中未包含任何密钥。公开试验端点按来源 IP 限制为每分钟 60 次工具调用；其 README 说明可在 URL 后附加 `?u=<任意标识>` 以区分同一出口 IP 下的用户，但这不是认证。若需规避公共限流，可改用本地 stdio 的 `npx -y jp-law-mcp@0.4.20261214`。

## 未实测与限制

- 本次生成未联网实测该端点，示例引用依据上游文档选择。
- 上游材料未提供完整的工具入参 JSON Schema。适配器按文档语义调用 `find_law`（同时传 `name` 与 `query`）、`get_article`（传 `law`、`law_id` 与 `article`）、`verify_citations`（传 `text`），并以实际响应为准；若上游启用严格额外字段校验或使用其他字段名，需要按真实 Schema 调整。
- 仅使用只读工具，不调用任何写操作。
- 未实现搜索能力：上游虽有 `search_law_text`，但材料未给出足够的入参和结果映射，不能可靠生成可解析的搜索结果引用。
- 未实现附则、别表、判例、条例及基本通達以外通達的核对，这些属于上游文档标明的未支持范围。
