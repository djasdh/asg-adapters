# Ludo AI 游戏资产生成任务适配器

本适配器对接 Ludo AI Game Assets 上游 MCP，服务地址为 `https://mcp.ludo.ai/mcp`，仓库为 `Ludo-AI/ludo-mcp`。当前只提供 `job` 对象，通过上游 `getApiJob` 工具读取异步生成任务。精灵、3D 模型、视频、音频等生成调用都会先返回任务 ID，结果需通过该任务对象查询。

## 地址与能力

- 对象引用格式：`ludo-ai-game-assets-aa2a9eba@job=<job-id>`，例如 `ludo-ai-game-assets-aa2a9eba@job=abc123`。
- 已知任务 ID 可直接冷启动读取，不依赖搜索、工具列表或历史会话。
- `resolve` 调用 `getApiJob({ id, wait: 30 })`，等待最多 30 秒；上游允许最长 60 秒轮询。
- 返回的任务对象保留上游字段，例如 `id`、`status`、`result`。任务未完成时状态可能为 `queued` 或 `running`；已完成后再读取可获得结果。
- 上游生成资产 URL 可能过期，需及时保存。

## 未提供的能力

没有提供搜索能力。材料中只明确给出了任务查询工具和文档搜索示例，没有可核验的任务列表、资产列表或单条文档读取接口，因此未猜测搜索或列表工具，也未生成无法解析的引用。未声明的 `game`、`model`、`video` 独立对象同样未被实现，以免把生成任务误当成已生成资产。

## 凭据与部署

上游要求 Ludo AI API Key，且 API 访问属于付费方案。请求头格式为：

```text
Authorization: ApiKey <你的 Ludo AI API Key>
```

在网关运行环境中设置 `LUDO_AUTHORIZATION`，其值包含完整前缀，例如 `ApiKey ...`。`gateway.yaml` 只使用 `env:LUDO_AUTHORIZATION` 占位，不包含实际凭据。未提供凭据时，读取会失败并可能返回 `OBJECT_AUTH_REQUIRED`；任务不存在时可能返回 `OBJECT_NOT_FOUND`。

部署时使用包含本适配器的 ASG 0.6.2 网关，并加载 `gateway.yaml` 中 `ludo-ai-game-assets-aa2a9eba` 扩展及对应 MCP 源。每个原生工具只绑定一个实例，本适配器仅绑定只读任务查询工具，不调用生成、取消、支付或反馈等写操作。

## 未实测说明

本适配器未使用真实 Ludo AI API Key 实际调用验证。任务 ID 的精确字符集和 `getApiJob` 的完整响应字段以上游实际接口为准；实现接受字母、数字及 `._:-` 组成的非空 ID，并保留上游任务对象原始内容。首次使用时应以有效任务 ID 核验状态流转和结果结构。
