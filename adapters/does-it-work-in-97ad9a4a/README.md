# Does It Work In 地图指南适配器

## 身份与上游

- 适配器 ID：`does-it-work-in-97ad9a4a`（平台与适配器身份分开，仅作为本适配器的扩展键与引用前缀）。
- 上游：Does It Work In，MCP 注册名 `com.doesitworkin/doesitworkin`，远端 Streamable HTTP MCP 服务，地址 `https://doesitworkin.com/mcp`。
- 上游用于验证旅行中数字服务（eSIM、VPN、支付、地图导航、交通卡等）在目的地的实际可用性，并提供目的地指南。

## 对象与地址

- 对象类型：`map`，表示某目的地的地图与导航应用可用性指南。
- 引用格式：`does-it-work-in-97ad9a4a@map=<slug>`。
- 可用格式示例：`does-it-work-in-97ad9a4a@map=china`、`does-it-work-in-97ad9a4a@map=japan`、`does-it-work-in-97ad9a4a@map=hong-kong`。
- 解析过程：从地址中取出目的地 slug，通过 `ctx.mcp.call('get_guide', { path: '/<slug>/maps' })` 冷启动读取上游指南，返回 `slug`、`path`、`url`、`title` 与上游原始 `guide` 内容。不依赖之前的搜索、工具列表或会话。
- 若 slug 格式非法，返回 `OBJECT_INVALID_REF`；若上游明确表示不存在对应指南，返回 `OBJECT_NOT_FOUND`；其他上游错误按失败抛出。

## 搜索

- 启用搜索能力 `gateway.search:does-it-work-in-97ad9a4a`。
- 实现调用 `search_guides({ q, topic: 'maps' })`，从上游返回的结构化内容中识别形如 `/<slug>/maps` 的路径，并转换为可解析的 `map` 引用；结果文本取标题与摘要并压成单行。
- 仅返回地图主题指南对应的引用，不返回无法解析为 `map` 对象的页面。

## 部署

- 面向 ASG 0.6.2，提供 `asg-extension.json`、`index.mjs`、`gateway.yaml`。
- `gateway.yaml` 为远端 HTTP MCP 配置，无需本地安装命令或 npm 包，无需 `/china/esim` 之外的自定义路径参数。
- 绑定两个只读原生工具：`get_guide` 与 `search_guides`，分别对应实例 `doesitworkin_get_guide`、`doesitworkin_search_guides`，并登记在扩展 `does-it-work-in-97ad9a4a` 的 `mcp_sources` 中。
- 写工具 `report_outdated_info` 未绑定，适配器不调用任何写操作。
- 仅通过 `ctx.mcp.call` 访问上游，不直接调用上游 HTTP API。

## 凭据要求

- 上游当前无需 API Key、账号或认证头，公开可读，部署时无需配置密钥，也不要写入任何实际凭据。
- 上游按 IP 限流约 60 次/分钟；如上游后续变更鉴权方式，需要在网关配置中以 `env:NAME` 注入对应请求头，本版本未包含任何凭据配置。

## 未实测说明

- 本适配器未在真实网络中联调实测，内容依据上游仓库 README 与 MCP 注册信息编写。
- `/<slug>/maps` 路径依据文档中的指南路径示例（如 `/china/esim`）和主题列表中的 `maps` 推导，需在部署后确认目标 slug 的该路径确实存在。
- `search_guides` 的响应字段结构未在材料中给出，当前实现按通用结构化对象递归查找 `path`/`url`/`href`/`link` 中的 `/slug/maps`；若上游返回纯文本或字段名不同，可能得到空结果，需按实际响应调整。
- 示例 slug `china`、`japan`、`hong-kong` 来自上游文档列举，实际可用性以线上返回为准。
