# Louvain 企业记忆适配器

适配器 ID：`louvain-a73a82eb`。平台身份是上游 MCP 服务 `ai.louvain/louvain`，适配器身份与平台身份分开。

## 上游与地址

- 上游：Louvain MCP，仓库 `louvain-ai/louvain-mcp`，服务版本 `1.1.0`。
- 地址：`https://louvain.ai/api/mcp`。
- 传输：远端 Streamable HTTP，网关中按 `type: http` 配置。
- 能力边界：只读；仅使用 `louvain_search_sources`、`louvain_read_source`、`louvain_entity`，不调用保存文件、整理目录、发讨论或更新任务等写工具。

## 凭据要求

Louvain 是托管服务，没有可粘贴的静态 API Key。用户需要拥有 Louvain 账号，并在支持远端 MCP OAuth 的客户端中完成浏览器 OAuth 2.1 授权，批准连接后按其可见权限读取数据。

`gateway.yaml` 不包含任何实际凭据，也不设置静态 `Authorization` 头。若部署环境的 MCP 客户端不支持远端 OAuth，上游调用会失败；适配器会把认证类错误转换为 `OBJECT_AUTH_REQUIRED`，搜索则返回 `ok: false` 和错误信息。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入网关扩展目录。
2. 将 `gateway.yaml` 中的 `search.sources` 和 `extensions` 合并到网关配置；三个绑定均为 `adapter_only: true`，只供本适配器调用。
3. 启动网关后，在客户端使用 Louvain 账号完成 OAuth 授权。
4. 搜索入口为 `gateway.search:louvain-a73a82eb`；对象地址由适配器生成，可直接冷启动读取，不依赖先执行搜索或保留会话。

## 对象与映射

- `document`、`chat`、`email`：搜索结果中能识别出来源类型且带有 id 的记录。地址形如 `louvain-a73a82eb@document=<URL 编码的来源 id>`；读取时调用 `louvain_read_source`。
- `company`：已知道实体 id 时，地址形如 `louvain-a73a82eb@company=<URL 编码的实体 id>`；读取时调用 `louvain_entity`。
- 搜索只返回能明确判断为邮件、聊天或文档，并且能提取到 id 的条目；类型未知或缺少 id 的条目会被跳过，避免生成不可解析的引用。搜索不生成公司引用，因为节选未提供 `louvain_entities` 的输入 Schema。
- 未建模 `answer`：文档把 `louvain_ask` 描述为提问并生成带引用的回答，但没有给出可独立寻址的答案 ID；将其暴露为持久对象会需要猜测接口。
- manifest 中的 `source-123`、`entity-123` 等只是地址格式示例，不代表库中真实存在的记录。缺少对象时返回 `OBJECT_NOT_FOUND`，地址格式错误时返回 `OBJECT_INVALID_REF`。

## 未实测情况

本次没有 Louvain 账号，无法完成 OAuth，也没有在真实工作区调用上游，因此以下内容需要在授权后核验：

- 节选只提供了工具名称和用途，没有附输入 Schema。当前按最小必要参数调用：`louvain_search_sources({query, limit})`、`louvain_read_source({id})`、`louvain_entity({id})`。如果上游实际字段名、必填项或类型不同，需要按真实 Schema 调整这些参数。
- 搜索结果中来源类型字段、来源 id 字段和正文摘要字段的实际命名未实测。实现会尝试常见的 `results/items/sources/data` 数组以及常见的 `id/sourceId/source_id`、`kind/type/source_type` 字段；若上游结构不同，可能返回空结果或需要调整解析。
- `louvain_entity` 返回的实体结构与 `louvain_read_source` 返回的正文结构未实测；读取失败、无权限、不存在和普通上游错误分别映射为 `OBJECT_UPSTREAM`、`OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND`，但需用真实错误响应确认分类是否准确。
- 远端 OAuth 是否能由实际 ASG 网关原生完成，取决于部署版本的 MCP 客户端能力，尚未验证。
