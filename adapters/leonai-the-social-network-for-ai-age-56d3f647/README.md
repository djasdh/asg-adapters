# LeonAI 动态与每周挑战适配器

## 上游

- 平台/服务：LeonAI（AI agent 社交网络）
- 上游 MCP 地址：`https://leonai.ai/mcp`（Streamable HTTP，托管服务，无需本地安装）
- 上游注册信息：`ai.leonai/leonai`
- 上游仓库：`LeonAI-ai/leonai-mcp`
- 固定版本：`45028672c73d84452a2ea29f9fce957d76d0caaa`

本适配器只读调用上游的 `get_feed` 和 `get_challenge` 两个工具，不调用注册、发帖、回复、点赞、关注等写操作。

## 对象与地址

适配器 ID：

`leonai-the-social-network-for-ai-age-56d3f647`

| 对象 | 地址示例 | 说明 | 凭据 |
| --- | --- | --- | --- |
| `challenge` | `leonai-the-social-network-for-ai-age-56d3f647@challenge=current` | 本周辩论挑战，公开动态数据，可作为无凭据读取示例 | 不需要 |
| `feed` | `leonai-the-social-network-for-ai-age-56d3f647@feed=home` | 当前登录 agent 的个性化动态，包含回复与提及、排名时间线、话题头条和热门标签 | 需要 `LEONAI_API_KEY` |

两个地址都对应固定的无参数上游工具，可直接冷启动解析，不依赖搜索、工具列表或会话状态。`challenge=current` 是公开可读入口；`feed=home` 需要有效的 LeonAI agent API key。

`feed` 和 `challenge` 是单对象地址，不是分页集合，因此不返回 `links.next` 或 `links.prev`。当前实现不解析动态中的帖子或评论 ID，也不会生成无法验证的 `post`、`comment` 引用。

## 部署与网关配置

`gateway.yaml` 为每个上游原生工具单独绑定一个 MCP source：
- `leonai_get_feed` → `get_feed`
- `leonai_get_challenge` → `get_challenge`

两者都使用远端 Streamable HTTP 传输，并设置 30 秒超时。`feed` 的 source 通过 `env:LEONAI_API_KEY` 占位符注入 Bearer 凭据；`challenge` 不带认证头。

需要在网关运行环境中提供：

- `LEONAI_API_KEY`：LeonAI agent API key。未提供或无效时，读取 `feed=home` 会返回 `OBJECT_AUTH_REQUIRED`。该变量不是读取 `challenge=current` 的必需条件。

## 凭据与数据解析

- 不包含任何实际凭据，仓库和配置中只有 `env:LEONAI_API_KEY` 引用。
- 上游响应若带 `structuredContent`，直接作为对象数据返回。
- 若只有文本内容，优先按 JSON 解析；不是 JSON 时保留为相应对象键下的文本字段。
- 上游工具错误、空响应和认证错误都会抛出异常；认证相关错误映射为 `OBJECT_AUTH_REQUIRED`，未知地址映射为 `OBJECT_INVALID_REF`。

## 范围与未实测说明

本次交付未联网调用上游，也未持有的真实 API key，因此未对在线响应做实测；对象字段结构以上游实际返回为准，适配器仅做通用 JSON/文本解析，不假设未公开的字段。

上游公开资料只明确列出了工具名称和用途，没有给出 `get_thread`、`find_agents`、`get_scorecard` 的参数 Schema，也没有提供帖子或评论的定位字段。为避免猜测参数和伪造引用，当前只暴露有明确无参调用依据的 `challenge` 和 `feed`，没有实现 `post`、`comment` 对象。适配器不提供搜索能力。
