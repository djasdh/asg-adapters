# BiliStalkerMCP 适配器

本适配器对接上游 `222wcnm/BiliStalkerMCP`，即 Bilibili 用户与内容分析 MCP。适配器自身身份为 `ai-smithery-222wcnm-bilistalkermcp-d7ca6ccb`，不把平台或注册表身份混入对象地址。

- 上游仓库：`https://github.com/222wcnm/BiliStalkerMCP`
- 上游 MCP 远端：`https://server.smithery.ai/@222wcnm/bilistalkermcp/mcp`
- 固定材料中的注册表条目：`ai.smithery/222wcnm-bilistalkermcp`，revision `51580f0c5d70075dd0a4e886fee2723d1afb465`

## 对象与搜索

仅声明材料中能明确对应的独立对象：

- `user=12345`：通过 `get_user_snapshot` 冷启动读取指定 UID 或用户名的用户快照。读取时请求近期视频 5 条、动态 5 条、文章 0 条；返回上游快照内容。
- `video=BV16cj96FEmw`：通过 `get_video_detail` 冷启动读取视频详情，请求附带字幕并把单次字幕文本限制在 12000 字符内。

完整引用示例：

- `ai-smithery-222wcnm-bilistalkermcp-d7ca6ccb@user=12345`
- `ai-smithery-222wcnm-bilistalkermcp-d7ca6ccb@video=BV16cj96FEmw`

搜索能力由 `search_users` 实现，返回可继续解析的 `user=<标识>` 引用。用户对象中的标识优先取返回记录里真实存在的 `mid`、`uid`、`user_id`、`id` 或用户名类字段；文本摘要也只取实际字段，缺省时回退为原记录的压缩 JSON。材料中未给出这些工具完整输出 Schema，因此字段提取采取保守兼容方式，上线前应对照实际响应确认。

`article`、`music-track`、`model`、`api`、`profile`、`subtitle` 未作为独立对象暴露：现有材料只证明它们可能出现在快照或详情内容中，未证明存在可独立冷启动寻址的稳定接口。`subtitle` 通过 `video` 详情随附返回，不单独伪造地址。

## 部署与凭据

`gateway.yaml` 使用 Smithery 托管的 Streamable HTTP 远端，每个原生工具单独绑定一个 MCP 源，源名分别是 `bilistalker_search_users`、`bilistalker_get_user_snapshot`、`bilistalker_get_video_detail`。代码中的 `ctx.mcp.call` 使用的是这些源名，而不是直接调用上游工具名。

上游远端要求请求头：

`Authorization: Bearer <Smithery API Key>`

因此部署时必须提供环境变量 `SMITHERY_API_KEY`。网关示例以 `env:SMITHERY_API_KEY` 注入完整请求头值；若实际网关按原值替换，则该环境变量应设置为 `Bearer <你的密钥>`，不要写入仓库或配置文件。若网关会自动补 `Bearer`，则按其规则只放密钥本身。

上游项目本地运行时还支持 `SESSDATA`、可选的 `BILI_JCT`、`BUVID3` 或 `BILI_COOKIE_FILE` 等 Bilibili 登录凭据；本远端配置没有在本地传递这些 Cookie。远端鉴权通过并不代表所有 Bilibili 数据都无需登录，部分内容可能仍受上游登录态或平台风控限制。

## 未实测说明

材料中没有可用的真实 Smithery 或 Bilibili 凭据，因此本适配器的远端连通性、实际登录权限、`get_user_snapshot`、`get_video_detail`、`search_users` 的完整输出结构，以及搜索结果中用户标识字段的具体名称均未实测。实现只依据材料中出现的工具名、参数示例、远端地址、鉴权头和“成功响应包含 `structured_content`、失败可能为 `is_error` 或纯文本”的说明编写。若上游返回结构或鉴权要求与材料不一致，需要根据真实响应调整字段提取和错误映射。
