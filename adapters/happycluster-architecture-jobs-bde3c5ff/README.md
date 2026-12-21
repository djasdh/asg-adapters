# HappyCluster 建筑与 BIM 职位适配器

## 上游与地址

- 上游：HappyCluster Architecture Jobs MCP，仓库 `David-IChunLin/happycluster-mcp`，版本 `1.0.1`。
- 服务地址：`https://www.happycluster.xyz/api/mcp`，传输方式为无状态 Streamable HTTP。
- 文档说明该服务免 API Key、只读，限流约为每 IP 每分钟 30 次请求、请求体 16 KB、单批最多 3 项。
- 上游页面：`https://www.happycluster.xyz/developers`。

## 部署

将 `gateway.yaml` 中的 `search.sources.happycluster_search_jobs` 与 `extensions.happycluster-architecture-jobs-bde3c5ff` 合并到网关配置，并把 `index.mjs` 作为扩展入口。扩展 ID 与 manifest 的 `id` 均为 `happycluster-architecture-jobs-bde3c5ff`。

该远端 MCP 不需要请求头凭据，因此配置中没有 `Authorization`、环境变量或 YAML 锚点。若上游以后要求鉴权，应在网关侧通过 `env:NAME` 注入，不应把凭据写入本仓库。

## 凭据要求

按上游 README，读取 `search_jobs` 无需登录、OAuth 或 API Key。本适配器未配置任何实际凭据。

## 业务对象

### `studio`

- 引用格式：`happycluster-architecture-jobs-bde3c5ff@studio=<slug>`
- 示例：`happycluster-architecture-jobs-bde3c5ff@studio=cookfox`、`happycluster-architecture-jobs-bde3c5ff@studio=handel-architects-2`
- 定位方式：从引用中取出 canonical slug，调用 `search_jobs({ studio: slug, limit: 20 })`，再根据每个职位记录的 `studioUrl` 是否指向 `/firms/{slug}` 精确校验。
- 返回内容：`slug`、`studioUrl`，以及该事务所在招职位的上游原始记录数组 `jobs`。因此可以冷启动读取，不依赖之前的搜索或会话。
- 未找到或没有匹配职位时返回 `OBJECT_NOT_FOUND`；引用格式错误时返回 `OBJECT_INVALID_REF`。

职位没有单独声明为对象，因为上游文档只公开了 `search_jobs`，没有提供按职位 ID 单独读取的工具，也没有给出真实可用的职位 slug 示例。为避免猜测或伪造职位 ID，职位作为 `studio.jobs` 的原始记录返回。

注册表中的 `access-token`、`api`、`portfolio` 是发现标签，未发现对应工具或业务读取接口，因此未实现为对象。

## 搜索能力

搜索入口 `gateway.search:happycluster-architecture-jobs-bde3c5ff` 只接收关键词，映射到 `search_jobs({ q, limit })`。`recallLimit` 会被限制在 1 至 20，缺省为 10。每条结果从 `studioUrl` 提取 slug，生成可解析的 `studio` 引用；文本为单行 JSON 形式的上游职位原始记录，过长时截断。同一事务所有多个职位时，可能出现多条结果共用同一个 `studio` 引用。

该适配器只能搜索和定位上游实际返回的事务所在招职位，不提供上游未公开的城市、薪资筛选参数或职位详情接口。

## 解析与未实测情况

- 上游 README 明确了输入参数及 `studioUrl`、`roleUrl`、`applyUrl` 等链接字段，但未给出 `search_jobs` 响应完整 JSON Schema。适配器优先读取 `structuredContent`；没有时解析第一条文本内容为 JSON，并在不超过四层的嵌套中查找结果数组，优先识别 `results`、`jobs`、`items`、`hits`、`data`。实际字段结构仍需以真实响应为准。
- 编写环境未实际访问上游，因此 `cookfox`、`handel-architects-2` 等示例是否当前有在招职位、真实响应数组位置、限流行为及远端可用性均未实测。
- 若上游返回结构与上述推断不符，读取或搜索会明确失败，不会用空数据冒充成功结果。
