# bump-fm-artist-audio-23fa85de

## 定位与能力边界

本适配器把 Bump.fm Artist Audio Tools MCP 中可核实的“音频响度分析”封装为一个只读业务对象 `audio`。对象读取的是一次指定音频 URL 的 EBU R128 响度分析结果，不是音频文件本身。

上游实际是远程 Streamable HTTP MCP，除 `tools/list` 外的所有 `tools/call` 都需要免费 Bump.fm Artist Account 授权。因此：

- 不提供搜索，也不声明 `provides: ["search"]`；证据中没有可调用的搜索或列表工具。
- 不提供 `artist`、`user` 对象；上游证据没有读取艺术家资料或用户资料的工具及返回 Schema。
- 只绑定 `bump_lufs_loudness_meter`，不把其余 DSP 工具逐个照搬为业务能力。
- 没有无凭据即可读取的实时数据示例；示例地址只说明 ref 格式，实际读取必须配置授权。

## 业务输入

调用 `resolve` 时，地址必须为：

```text
bump-fm-artist-audio-23fa85de@audio=<encodeURIComponent(https 音频 URL)>
```

其中 `audio=` 后面必须是经过 `encodeURIComponent` 编码的完整 `https` URL。适配器会：

1. 校验前缀并解码 URL。
2. 解析 URL，要求协议为 `https`、存在主机名、且不内嵌用户名或密码。
3. 将解码后的 URL 作为 `audioUrl` 传给上游工具。

示例 ref：

```text
bump-fm-artist-audio-23fa85de@audio=https%3A%2F%2Fdownload.samplelib.com%2Fwav%2Fsample-3s.wav
```

示例中的音频 URL 是公开示例素材地址；能否被上游拉取仍取决于上游网络策略和当时的可用性。所有真实读取都需要授权，不存在无凭据即可成功的实测示例。

## 业务输出

成功时返回：

```json
{
  "type": "audio",
  "data": {}
}
```

`data` 是上游 `bump_lufs_loudness_meter` 返回的响度分析对象，字段以上游实际响应为准。适配器不会补写 LUFS、真峰值或规范化结果。

如果上游提供 `structuredContent`，直接将其作为 `data`；否则读取 `content` 中的文本：文本可解析为 JSON 时作为 `data`，不能解析时返回 `{ "text": "原始文本" }`。数组会包装为 `{ "items": [...] }`，避免把非对象值冒充为对象。

本对象没有已证实的后续分页，因此不返回 `links`；也不预取其他工具或关联对象。

## 上游工具及必要的中间转换

| 项目 | 值 |
| --- | --- |
| 上游 MCP | `https://tools-bump-fm.vercel.app/api/mcp` |
| 原生工具 | `bump_lufs_loudness_meter` |
| 上游参数 | `{ "audioUrl": "<解码后的 https URL>" }` |
| 适配器转换 | ref 解码、URL 校验、参数名映射 `audioUrl`、结果信封解析、错误分类 |

`audioUrl` 参数名的依据是上游 `SECURITY.md` 中对 `audioUrl` 抓取及 12 MB WAV 限制的说明，以及 README 中该工具的 WAV 响度分析用途；任务未提供完整工具输入/输出 Schema，因此没有推断其他可选参数，也不传任何未证实参数。

错误处理：

- 地址格式、编码或 URL 协议无效：`OBJECT_INVALID_REF`。
- 上游提示未授权、令牌无效、401、403、OAuth 或 Bearer 问题：`OBJECT_AUTH_REQUIRED`。
- 上游 `isError` 为真或其他上游错误：`OBJECT_CALL_FAILED`。
- MCP 结果或内容为空、无法形成对象：`OBJECT_RESPONSE_INVALID`。

上游错误只会作为错误抛出，不会被包装成 `audio` 对象或空壳数据。

## 部署

`gateway.yaml` 使用远程 HTTP 传输，不启动本地 npm 进程。私有来源名为 `bumpfm_audio_lufs`，且已经列入 `extensions.bump-fm-artist-audio-23fa85de.mcp_sources`。部署时需保证网关能够访问 `https://tools-bump-fm.vercel.app/api/mcp`，并允许至少 60 秒的工具超时。

## 凭据要求

需要先创建免费 Bump.fm Artist Account，并在 `https://tools-bump-fm.vercel.app/mcp` 取得签发的 Bearer 令牌。当前 `gateway.yaml` 只支持静态请求头，不实现 OAuth 2.1 交互流程。

设置环境变量：

```text
BUMP_MCP_AUTHORIZATION=Bearer <有效的 Bump.fm MCP 令牌>
```

该环境变量的值是完整的 `Authorization` 请求头值，必须包含 `Bearer ` 前缀；网关通过 `env:BUMP_MCP_AUTHORIZATION` 整体注入，不会自动补前缀。不要将真实令牌写入仓库、manifest、gateway.yaml 或本说明。

若未设置该变量或令牌过期，本适配器会返回 `OBJECT_AUTH_REQUIRED`；不会尝试匿名调用，也不会读取本地文件或绕过 OAuth。

## 未实测情况

- 本包编写时没有可用的 Bump.fm Artist Account 令牌，`bump_lufs_loudness_meter` 的真实成功响应未实测。
- 上游提供了工具名称、用途、远程地址和认证要求，但没有提供该工具的完整 JSON Schema；`audioUrl` 参数及返回结构尚未通过真实调用确认。
- 示例 WAV 地址只用于展示公开可引用的 ref 格式，未测试上游是否接受该具体 URL。
- 如果实际工具参数名或返回信封与上述证据不符，适配器会显式报错，不会伪造分析结果；届时需依据真实 `tools/list` 返回的 Schema 调整 `audioUrl` 映射及校验。
