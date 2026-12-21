# Echoteka 音频母带处理适配器

## 上游与地址

- 上游：`Echoteka/echoteka-mcp` 提供的远程 MCP 服务，固定版本信息为 `0.6.1`。
- 服务地址：`https://echoteka.ai/mcp`，传输方式为 Streamable HTTP。
- 本适配器标识：`echoteka-audio-mastering-for-ai-song-aae4a0e4`。
- 实际调用的上游工具：`get_service_info`、`check_limits`、`list_presets`。

## 可寻址对象

| 对象 | 引用格式 | 上游工具 | 说明 |
|---|---|---|---|
| `service` | `echoteka-audio-mastering-for-ai-song-aae4a0e4@service=info` | `get_service_info` | 服务功能、免费范围与规则说明。 |
| `limits` | `echoteka-audio-mastering-for-ai-song-aae4a0e4@limits=current` | `check_limits` | 免费次数、重置时间、额度余额及上传限制。 |
| `presets` | `echoteka-audio-mastering-for-ai-song-aae4a0e4@presets=all` | `list_presets` | 预设目录及各预设目标响度。 |

三个地址均为固定地址，不需要先搜索或依赖之前的会话。适配器直接透传上游返回的对象；若上游返回文本内容，则解析其中的 JSON。未知地址返回 `OBJECT_INVALID_REF`，工具错误、空内容或非对象 JSON 均作为读取失败处理。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放在同一扩展目录。
2. 将 `gateway.yaml` 中的 `search.sources` 三项和 `extensions` 配置合并到网关配置。
3. 三个上游工具分别绑定为独立实例，并全部列入扩展的 `mcp_sources`。
4. 确保运行环境可访问 `https://echoteka.ai/mcp`，且网关能够解析并调用该 Streamable HTTP 地址。

## 凭据要求

使用公开的匿名端点 `https://echoteka.ai/mcp`，无需 API Key、账号或额外请求头，因此网关配置中没有 `Authorization` 或其他密钥占位符。上游文档另提供需要浏览器授权的 `https://echoteka.ai/mcp/oauth`，用于访问个人账号母带；本适配器未使用该端点。

## 未提供的能力

- 未提供搜索入口：证据中没有可用的搜索工具或可验证的结果字段，三个对象只能按固定地址读取。
- 未暴露分析与渲染工具（如 `analyze_track`、`preview_styles`、`master_track`）、批处理工具及任务轮询工具：其输入参数、文件或任务 ID 格式未在材料中完整给出，无法保证真实引用可冷启动解析。
- 未暴露短视频与任务规划工具：材料仅列出部分名称和行为，缺少完整参数与结果格式。
- 本适配器只读，不调用任何创建、渲染、构建或写入类工具。

## 未实测说明

本适配器未连接上游进行实际调用验证。对象地址和调用方式仅依据所给材料中的工具名称及“免费、匿名可用”的说明设计；三个工具均不需要参数，因此未猜测额外输入。上游响应的具体字段名未在材料中给出，适配器按原样透传，不承诺特定字段。实际部署前应确认匿名端点可访问、返回内容为 JSON 对象，并核对响应与角色权限。
