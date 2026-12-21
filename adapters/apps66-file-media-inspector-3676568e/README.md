# Apps66 文件与媒体检查适配器

适配器 ID：`apps66-file-media-inspector-3676568e`。上游为 **Apps66 File & Media Inspector Tools**（仓库 `PeakProductivity/apps66-mcp`，服务器名 `io.github.PeakProductivity/apps66-tools`），它不是本适配器或网关的一部分。

## 上游与地址

- MCP 地址：`https://apps66.com/api/mcp`（Streamable HTTP，无状态）
- 文档与工具说明：`https://apps66.com/mcp`
- 上游仓库：`https://github.com/PeakProductivity/apps66-mcp`
- 官方说明该服务只读且不需要 API Key。
- 适配器通过 `ctx.mcp.call` 调用原生工具，不直接访问 HTTP，不调用任何写操作。

## 对象与调用映射

| 对象类型 | 含义 | 上游工具 |
| --- | --- | --- |
| `file` | Amazon 卖家平铺文件预检报告 | `preflight_amazon_flat_file` |
| `audio` | 音频响度合规报告 | `check_audio_loudness_compliance` |
| `game` | 游戏音频容器头解析报告 | `inspect_game_audio_header` |
| `subtitle` | 字幕 QC 校验报告 | `validate_subtitles` |

上游工具不保存结果，也没有可枚举的记录 ID，因此对象地址采用自包含形式：

```text
apps66-file-media-inspector-3676568e@<类型>={"参数名":"参数值"}
```

`=` 后面必须是 JSON 对象，其中每个键值会原样传给对应上游工具。适配器不猜测或改写业务字段，也不生成内部 ID；同一地址可冷启动读取，不需要先搜索或维持会话。参数名必须是 ASCII 标识符，不接受 `__proto__`、`constructor`、`prototype`。不提供搜索、分页或 `links`，因为节选未给出可验证的搜索或实体关联接口。

`recommend_apps66_tool` 已在网关绑定，但未暴露为对象：它是工具路由辅助能力，不是文件或媒体检查报告。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 片段并入使用 ASG 0.6.2 契约的网关。
2. `gateway.yaml` 的 `search.sources` 为每个上游工具分别声明一个 MCP 实例，`extensions` 下的适配器 ID 引用全部实例。
3. 传输方式直接使用上游远程 HTTP 地址，不需要安装 npm 包，也不使用 stdio 桥接。部署环境需能通过 HTTPS 访问 `https://apps66.com/api/mcp`。
4. `index.mjs` 是零依赖 ESM 单文件，导出 `resolve`，入口与清单一致。

## 凭据要求

当前不需要凭据，网关配置未设置任何认证请求头。若上游以后要求鉴权，应由部署环境注入密钥，并在 `transport.headers` 中使用类似 `Authorization: env:APPS66_TOKEN` 的环境变量占位；不要把实际令牌写入清单、代码或本文档。

## 未实测情况

- 未对远程端点发起实际请求，以上结论来自任务节选中的注册表信息和 README。
- 节选没有提供五个工具的 `inputSchema` 或真实返回样例。因此适配器只做“JSON 参数对象原样透传”，不硬编码字段转换；上游若返回错误，会作为 `OBJECT_UPSTREAM_ERROR`（401/403/鉴权提示时为 `OBJECT_AUTH_REQUIRED`）抛出，不会当作对象数据返回。
- 清单中的示例地址用于展示地址格式，其字段名（如 `platform`、`integratedLufs`、`base64`、`format`、`profile`）是依据 README 语义拟定的，未由上游 Schema 证实，可能需按 `https://apps66.com/mcp` 的实时参数说明调整，不能保证直接调用成功。
- 未验证上游 `structuredContent` 或文本 JSON 的具体包裹结构；适配器只接受非数组对象结果，其他形态按上游格式错误处理。
