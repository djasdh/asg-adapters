# Sleep with the Earth 适配器

适配器 ID 为 `sleep-with-the-earth-bf66e433`，与上游 MCP 标识及平台分开。本适配器只读调用远程 MCP 服务，不把上游工具名当作对象类型。

## 上游与地址

- 上游：Sleep with the Earth，仓库 `sleepwiththeearth/agent-skills`，子目录 `mcp-server`，修订 `29e07b5d440d712180d90f06e7e5c577289ac07d`（证据所给版本）。
- 协议与地址：Streamable HTTP，`https://mcp.sleepwiththeearth.com/mcp`。
- 平台和领域来源：`noaa` / `environment`；适配器身份仍为 `sleep-with-the-earth-bf66e433`。
- 该服务为无会话、无存储的只读远程服务，每个请求独立处理。

## 部署

将本目录的清单、`index.mjs` 和网关片段部署到 ASG 扩展环境即可，不需要本地 npm 包或启动子进程。`gateway.yaml` 中四个原生工具分别绑定为独立 MCP 实例，并全部列入扩展的 `mcp_sources`；当前适配器实际寻址的是：

- `place`：调用 `earth_tonight`，参数来自 `place`、`date`、`timezone`。
- `note`：调用 `sound_guide`，参数来自 `note` 中的问题。

`earth_clock` 与 `focus_sound` 也已按原生工具绑定，但当前没有为它们虚构额外对象。

## 凭据要求

无需凭据、登录、API Key 或 Cookie。上游没有会话或账户要求；调用链中的 NOAA 公开 Kp 数据由上游服务自行读取，适配器不直接访问 NOAA，也不需要环境变量密钥。

## 引用与示例

- 公开且无需登录的 `place` 示例：`sleep-with-the-earth-bf66e433@place=Melbourne`。该调用会返回地点夜晚信息，并包含上游从 NOAA 读取的当前地磁活动，属于公开动态数据示例。
- 坐标示例：`sleep-with-the-earth-bf66e433@place=-37.8136,144.9631&date=2026-12-21`。
- 说明示例：`sleep-with-the-earth-bf66e433@note=What%20is%20brown%20noise%3F`。

地址解析、城市/坐标参数转换和工具调用均封装在适配器内；已知引用可直接冷启动读取，不依赖搜索记录、工具列表、会话或历史对话。未提供搜索能力，因为现有证据没有可核实的搜索结果列表或分页输出 Schema。

## 未实测情况

本次交付未向线上 `https://mcp.sleepwiththeearth.com/mcp` 发送真实请求，因此未实测实时网络可达性、具体响应字段命名及 `sound_guide` 返回的是结构化内容还是纯文本。实现按已公开的服务器代码和说明处理：优先使用 `structuredContent`，否则读取文本并尝试解析 JSON，无法解析时以 `{ text }` 保留原说明。上游对象字段未经重新命名或补造。若上游未来修改返回结构或字段名，适配器会原样透传新结构，可能需要重新核对 Schema。
