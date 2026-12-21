# aiboom AI Studio 模型目录适配器

适配器 ID：`aiboom-ai-studio-84a16679`

## 上游

- 上游服务：aiboom AI Studio MCP
- 上游地址：`https://aiboom.ai/mcp`（Streamable HTTP）
- 上游仓库：`https://github.com/tenlyra-ai/aiboom-mcp-recipes`
- 仓库给出的上游版本：`1.0.0`
- 本适配器仅绑定只读工具 `catalog`，不调用 `quote`、`start`、`status`。

`catalog` 返回实时媒体模型目录，按 `video`、`image`、`music` 分组，并提供价格、时长、画幅、可用性等信息。

## 对象与引用

仅声明 `model` 对象：

```text
aiboom-ai-studio-84a16679@model=vivix_w12
aiboom-ai-studio-84a16679@model=nano_banana_3
aiboom-ai-studio-84a16679@model=suno-v6
```

- `resolve` 每次冷启动调用 `catalog`，按 `modelId` 查找模型，不依赖历史搜索、会话或工具列表。
- 模型 ID 来自上游目录；同时兼容目录中常见的 `id`、`modelId`、`model_id`、`slug`、`key` 字段。
- 搜索按关键词匹配实时目录；中文“视频 / 图片 / 音乐”会映射到对应英文分组。结果的 `ref` 可直接交给 `resolve`。
- 未实现的错误码：地址格式错误为 `OBJECT_INVALID_REF`，模型不存在为 `OBJECT_NOT_FOUND`，鉴权失败为 `OBJECT_AUTH_REQUIRED`，其余读取异常为 `OBJECT_UNAVAILABLE`。

未声明 `image`、`video` 对象：生成结果需要先调用写操作 `start` 产生 `jobId`，而 `status` 依赖该 `jobId`。当前只读范围内没有可枚举、可冷启动定位的图像或视频任务列表，因此不伪造 ID，也不提供空壳对象。

## 部署

`gateway.yaml` 使用远端 HTTP MCP 源，将 `catalog` 单独绑定为 `aiboom_ai_studio_84a16679_catalog`，并以 `adapter_only: true` 供本适配器的 `resolve` 与搜索入口通过 `ctx.mcp.call` 调用。

不需要 `npx` 或本地进程。

## 凭据要求

上游文档给出的连接方式为 OAuth 2.1 PKCE 交互登录，或使用在 aiboom.ai 的 MCP 页面创建的 Bearer Token。本部署使用静态请求头：

```yaml
Authorization: "env:AIBOOM_MCP_TOKEN"
```

环境变量 `AIBOOM_MCP_TOKEN` 需设置为完整的请求头值，例如：

```text
Bearer <你的 aiboom MCP Token>
```

不要在配置文件中写入实际令牌。交互式 OAuth 流程不在本适配器的静态请求头部署范围内；没有令牌时，`resolve` 预期返回 `OBJECT_AUTH_REQUIRED`，搜索返回 `ok:false` 的 API 错误。

## 搜索

搜索入口为 `gateway.search:aiboom-ai-studio-84a16679`，供 `provides: ["search"]` 使用。支持英文模型名、分组关键词以及中文分组别名，例如：

```text
vivix video
nano banana image
suno music
视频 模型
```

搜索结果中的 `text` 为单行模型目录摘要，`ref` 可直接用于对象解析。

## 未实测说明

当前交付环境没有配置可用的 aiboom MCP Token，未对 `https://aiboom.ai/mcp` 发起实测请求。以下内容以仓库 README 为据，未在本环境验证：

- `catalog` 的实际响应外层结构与全部字段；
- 鉴权失败时上游错误文本的具体格式；
- `vivix_w12`、`nano_banana_3`、`suno-v6` 等示例模型 ID 在实时目录中的当前可用性；
- 无凭据访问是否存在。当前按上游文档要求凭据处理，未提供无凭据示例。

实现已对 `structuredContent` 或文本 JSON、`video/image/music` 分组、`models` / `catalog` 容器做兼容解析；若上游响应结构变化，可能返回空结果或 `OBJECT_UNAVAILABLE`，需结合实时响应调整。
