# viroo-ai-64927a13（viroo.ai 视频工作流适配器）

## 概述

本适配器把 viroo.ai 远端 MCP 中可查证的只读能力封装为一个业务对象 `workflow`：按名称读取官方视频制作工作流说明。上游为生成式视频服务，其产品视频、短视频、视频生成等操作均属于付费写入操作，且材料未提供任何用于搜索或读取 product / short-video / video 的只读工具及响应 Schema，因此本适配器不虚构这些对象，也不暴露生成类工具。

## 业务输入

- 地址格式：`viroo-ai-64927a13@workflow=<name>`
- `<name>` 仅接受上游技能文档中明确出现的六个工作流名称：
  - `animate-photo`
  - `product-video`
  - `story-scene`
  - `tiktok-video`
  - `ugc-ad`
  - `clone-viral-video`
- 非法地址格式抛出 `OBJECT_INVALID_REF`；格式合法但名称不在六个已收录名称内时抛出 `OBJECT_NOT_FOUND`，不会把未知名称透传给上游。

## 业务输出

- 返回对象类型 `workflow`。
- `data` 包含：
  - `name`：工作流名称；
  - `guidance`：上游返回的工作流纯文本建议（工具选择、提示词写法、默认参数、费用确认、状态查询频率等）。
- 若上游返回 `structuredContent`，则将其字段与 `name` 合并返回。
- 本对象不返回 `links`。
- 上游 `isError` 时抛错：错误文本疑似鉴权失败（unauthorized / 401 / auth / login / sign in）时带 `OBJECT_AUTH_REQUIRED`，其余带 `OBJECT_READ_FAILED`；空响应同样抛 `OBJECT_READ_FAILED`。

## 上游工具及中间转换

- 上游工具：`get_workflow`
- 调用参数：`{ "name": "<工作流名称>" }`
- 中间转换：
  - 解析并校验地址中的 `workflow=<name>`；
  - 调用 `viroo_get_workflow`（由网关绑定到上游 `get_workflow`）；
  - 优先读取 `structuredContent`；否则拼接 `content` 中 `type === "text"` 的文本作为 `guidance`；
  - 校验结果非空后包装为 `{ type: "workflow", data }`。

## 未实现的能力及原因

- 未提供搜索能力：材料中没有上游搜索工具或列表工具，`get_workflow` 需要精确的工作流名称，无法据此实现真实召回。
- 未声明 `product`、`short-video`、`video` 对象：材料只描述了生成流程与 `get_video_status` 的存在，未给出读取这些对象的工具名、参数 Schema、响应结构和真实可用的 `job_id` 示例；伪造引用或空壳数据违反契约。
- 未暴露视频生成、`confirm_credits` 等工具：它们属于付费写入操作，不符合只读访问约束。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明部署到扩展包目录。
2. `gateway.yaml` 中 `viroo_get_workflow` 已绑定上游原生工具 `get_workflow`，传输方式为远端 HTTP，地址 `https://viroo.ai/api/mcp`，超时 30000 毫秒。
3. 需要在网关侧确保 MCP 会话可访问该远端地址；`extensions.viroo-ai-64927a13.mcp_sources` 仅包含 `viroo_get_workflow`。

## 凭据要求

- viroo.ai 的官方说明要求用户在 MCP 客户端中连接 viroo 并登录 viroo.ai 账号（OAuth 登录流程），材料未提供 API Key 或自定义认证头名称。
- 因此本适配器未硬编码、也未猜测 `Authorization` 等请求头；如需网关代为完成认证，应由部署环境按 viroo.ai 实际支持的 OAuth 或网关认证配置接入，凭据只通过环境变量或网关安全配置提供，不得写入本扩展包。
- `get_workflow` 是否可在未登录状态下调用无法从材料确认；若上游要求登录，会按上述错误映射返回 `OBJECT_AUTH_REQUIRED`。

## 未实测说明

- 本扩展包未在真实 viroo.ai 远端 MCP 上实际调用验证：未确认 `get_workflow` 的线上响应是否严格为纯文本、是否要求登录、以及网关对远端 OAuth 的支持方式。
- `structuredContent` 分支为兼容性兜底，未获得上游该字段的实际 Schema 证据。
- 工作流名称集合仅来自仓库内技能文档，未通过线上工具列表再次校验。
