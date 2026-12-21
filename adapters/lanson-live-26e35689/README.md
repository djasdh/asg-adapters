# Lanson Live 单源适配器

## 上游与地址

- 上游：Lanson Live（MCP 注册名 `io.github.lansonai/lanson-live`，版本 `1.0.3`）
- 仓库：https://github.com/lansonai/lanson-context-mcp
- 官网：https://www.lansonai.com
- 远端地址：`https://ctx.lansonai.com/live/mcp`（Streamable HTTP）

## 部署

`gateway.yaml` 为该远端 MCP 的 3 个原生工具分别配置了独立源：

- `lanson_live_transcribe_audio` → `transcribe_audio`
- `lanson_live_transcribe_video` → `transcribe_video`
- `lanson_live_get_transcript` → `get_transcript`

扩展键为 `lanson-live-26e35689`，与 `asg-extension.json` 中的 `id` 一致。加载器将适配器入口 `index.mjs` 与上述 MCP 源一起注册后即可按对象地址解析。

## 凭据要求

该服务描述为搜索“你的”转录内容，实际使用大概率需要账号令牌；当前配置以 `envelope` 中的 `Authorization: env:LANSON_LIVE_TOKEN` 引用环境变量 `LANSON_LIVE_TOKEN`，仓库中不包含任何实际凭据。运行前需由部署环境注入该变量。上游实际认证方式（静态 Bearer、OAuth 或其他头格式）未经查证，如与服务端要求不符，应调整 `gateway.yaml` 中的头配置以及所需环境变量。

## 对象与地址

- `audio`：`lanson-live-26e35689@audio=<URL 编码后的 http(s) 音频地址>`，调用音频转录工具。
- `video`：`lanson-live-26e35689@video=<URL 编码后的 http(s) 视频地址>`，调用视频转录工具。
- `transcript`：`lanson-live-26e35689@transcript=<转录记录 ID>`，按 ID 读取已保存记录。

解析结果优先使用上游 `structuredContent`，否则尝试解析文本内容中的 JSON，纯文本则包装为 `{ text }`。上游返回错误时会区分授权错误、未找到与其他失败。

## 未实测与已知限制

- 输入材料仅包含 MCP 注册表条目与对象提示，没有提供各工具的真实名称、参数 Schema 或响应 Schema。因此 `transcribe_audio`、`transcribe_video`、`get_transcript` 的工具名以及参数名 `url`、`id` 是按服务描述推断的，**尚未实测**；若与上游实际接口不符，需据实际工具列表修正 `gateway.yaml` 和 `index.mjs`。
- 转录记录 ID 的真实格式未提供，示例 `tr_sample_001` 仅用于演示地址格式；代码按 `[A-Za-z0-9._:-]` 校验并原样传给上游。
- 未启用对象搜索能力：上游虽有“搜索转录”的描述，但缺少查询参数与结果结构，无法在不猜测接口的前提下提供准确的搜索实现。
- 所有操作均为只读，不调用任何写入或修改类工具。
