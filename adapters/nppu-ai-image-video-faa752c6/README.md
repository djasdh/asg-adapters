# NPPU AI 图像与视频工具目录适配器

## 上游与地址

- 上游：NPPU – AI Image & Video Tools，MCP Registry 标识 `ai.nppu/mcp`，版本 `1.5.0`。
- 上游仓库：`https://github.com/nppu-prog/nppu-mcp`，固定版本 `9118e94eb159cc8722b9083dfa502dc3829fc888`。
- 服务地址：`https://nppu.ai/mcp`，Streamable HTTP。
- 国内站 `https://nppu.cn/mcp` 是账号与余额独立的另一服务，本适配器未配置。

## 提供的能力

- 对象 `api`：可独立寻址的 NPPU 工具目录条目。地址格式为 `nppu-ai-image-video-faa752c6@api=<工具名>`，读取时调用 `get_tool`，返回该工具的用途、入参和报价等目录信息。
- 搜索：搜索入口 `gateway.search:nppu-ai-image-video-faa752c6` 调用 `search_tools`，返回带 `api=<工具名>` 引用的搜索结果，结果可继续通过对象地址读取详情。
- 仅绑定 `search_tools` 与 `get_tool` 这两个只读目录工具。图像、视频生成属于写操作；任务轮询接口与图像、视频结果读取接口的工具名和 Schema 未在材料中给出，因此未声明 `image`、`video`、`task` 对象，避免伪造地址。`access-token` 属于凭据，不作为业务对象暴露。

## 凭据要求

- 根据上游说明，`search_tools` 与 `get_tool` 无需登录，因此网关中的两个来源都没有配置鉴权头，可直接冷启动读取。
- 实际生成图像或视频需要 NPPU 账号的 OAuth 2.1 登录，或在工作台创建 API Key 后发送 `Authorization: Bearer ...`。本只读适配器不调用这些写工具，故未声明凭据来源。
- 本文件和网关配置不包含任何实际凭据。

## 部署

网关配置中的两个来源都是远端 HTTP MCP，无需本地安装、构建或启动进程。将 `gateway.yaml` 片段合并到网关配置，并加载 `asg-extension.json` 与 `index.mjs` 即可。

## 未实测情况

- 材料节选未提供可执行环境、完整工具 Schema 或真实响应样例，本次未联网调用上游。
- 实现按 `search_tools` 接收 `{query}`、`get_tool` 接收 `{name}` 的常见接口形式调用，并优先读取 `structuredContent`，否则尝试解析文本中的 JSON；实际字段名或响应包装若与材料所述不同，需要按真实 Schema 调整。
- 搜索结果解析接受数组，以及 `tools`、`results`、`items`、`data` 下的条目列表；若上游返回非 JSON 的纯文本目录，当前实现会返回格式无法识别的错误，而不会伪造结果。
