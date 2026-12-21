# Context7 单源适配器

## 上游

- 上游项目：`upstash/context7`
- 仓库地址：https://github.com/upstash/context7
- 远端 MCP 地址：https://mcp.context7.com/mcp
- 使用的上游工具：`resolve-library-id`、`query-docs`

## 提供的对象与搜索

- 对象类型：`documentation`
- 对象地址格式：`context7-upstash@documentation=<libraryId>?q=<urlencoded query>`
- 无凭据示例地址：`context7-upstash@documentation=/vercel/next.js?q=app%20router`
- 搜索入口：`gateway.search:context7-upstash`

搜索会先调用 `resolve-library-id` 解析匹配的文档库，再调用 `query-docs` 读取文档片段。返回的 `ref` 同时包含库 ID 与原始查询，因此可脱离搜索过程冷启动读取。

## 部署

将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入同一扩展目录。`gateway.yaml` 为网关配置片段，声明两个仅适配器使用的远端 HTTP MCP 源，分别绑定 `resolve-library-id` 和 `query-docs`。适配器只通过 `ctx.mcp.call` 访问上游，不执行写操作，也不依赖本地 npm 包。

## 凭据要求

当前配置未设置任何凭据或请求头，示例读取路径按公开端点设计。若目标环境中的 Context7 端点、配额或网络策略要求 API Key 或登录，则需在网关侧为上述两个 MCP 源补充相应的鉴权头或访问条件；本包不包含实际凭据。

## 未实测与限制说明

本次交付未对线上 MCP 端点发起真实请求，示例地址与搜索结果均未在线实测。搜索依赖 `resolve-library-id` 返回文本中的库 ID 标记；若上游响应格式或工具参数 Schema 发生变化，解析会失败并返回错误。适配器不猜测或构造不存在的库 ID。
