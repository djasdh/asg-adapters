# VidoGrid 适配器

适配器 ID：`vidogrid-956c5fc9`。

## 上游与地址

- 上游：VidoGrid MCP（`io.github.vidogrid/vidogrid-mcp`），仓库 `vidogrid/vidogrid-mcp`，修订 `b141538f17f47ebf465eb479e2120e1937d77e16`。
- 地址：`https://mcp.vidogrid.org/mcp`
- 传输：Streamable HTTP。
- 平台身份与适配器身份分开：平台是 VidoGrid，适配器 ID 固定为 `vidogrid-956c5fc9`。

## 凭据要求

VidoGrid 使用浏览器 OAuth 登录，文档未提供无需凭据即可读取的公开动态数据。生成、查询任务和下载结果都需要账号授权，因此本适配器无法提供匿名成功读取示例。

网关配置通过 `VIDOGRID_ACCESS_TOKEN` 注入 `Authorization` 请求头。该环境变量的值应为完整的请求头内容，例如 `Bearer <access_token>`，其中访问令牌需由 VidoGrid OAuth 流程取得。不要把实际令牌写入 YAML、清单或代码。令牌刷新和过期处理由网关或部署环境负责。

## 部署

`gateway.yaml` 只绑定只读工具 `vidogrid_get_task`，不绑定任何生成、上传、编辑或删除工具。部署前设置：

```sh
export VIDOGRID_ACCESS_TOKEN='Bearer <access_token>'
```

适配器只通过 `ctx.mcp.call` 调用上游。每个对象都按任务 ID 冷启动读取，不依赖之前的搜索、工具列表或会话状态。

## 对象与地址

| 对象类型 | 地址格式 | 含义 |
| --- | --- | --- |
| `image` | `vidogrid-956c5fc9@image=<task-id>` | 图像生成任务及其结果记录 |
| `music-track` | `vidogrid-956c5fc9@music-track=<task-id>` | 音乐或音频生成任务及其结果记录 |
| `video` | `vidogrid-956c5fc9@video=<task-id>` | 视频生成或编辑任务及其结果记录 |

地址中的 ID 是 VidoGrid 任务 ID。清单中的 UUID 仅用于展示格式，不是线上真实任务 ID。解析时读取 `vidogrid_get_task` 的 `structuredContent`，若没有则以 JSON 文本解析；支持常见的 `task`、`data`、`result` 包裹层。返回数据保留上游任务字段，并确保带有 `id`。

若任务记录明确给出媒体类型，适配器会校验其与地址类型一致；类型不一致或任务 ID 不一致时返回 `OBJECT_NOT_FOUND`。授权失败映射为 `OBJECT_AUTH_REQUIRED`，其他上游错误映射为 `UPSTREAM_ERROR`。

## 未实测情况

本次交付没有 VidoGrid 账号或 OAuth 访问令牌，未调用真实上游，也没有可验证的线上任务 ID。以上能力仅依据仓库 README、包信息和 MCP 注册信息编写。

上游节选未包含 `vidogrid_get_task` 的完整输入、输出 JSON Schema，也未给出真实错误文本。当前实现按 `task_id` 参数调用，并依据常见的 `type`、`kind`、MIME 类型及输出列表字段识别媒体类型。接入真实账号前，需要用上游实际 Schema 和响应样例核对参数名、响应包裹结构、类型字段、未完成任务的表现以及错误码映射。`list_media`、`list_models`、`balance` 及其他工具未在本适配器中暴露，因为节选不足以确认其参数和可独立寻址的结果结构。
