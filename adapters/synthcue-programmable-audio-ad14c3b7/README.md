# SynthCue 可编程音频适配器

适配器 ID：`synthcue-programmable-audio-ad14c3b7`

## 上游与地址

- 上游：SynthCue Programmable Audio MCP，远程 Streamable HTTP 服务。
- 上游 MCP 地址：`https://api.synthcue.com/mcp`
- 上游仓库：`https://github.com/synthcue/synthcue-mcp`
- 适配器地址示例：
  - `synthcue-programmable-audio-ad14c3b7@voice_catalog=all`
  - `synthcue-programmable-audio-ad14c3b7@credit_balance=current`

`voice_catalog` 调用上游 `list_voices`，返回可用音色目录。`credit_balance` 调用上游 `get_balance`，返回当前密钥的剩余额度、套餐等级和有效期。两个对象均为只读资源，没有独立的分页或子对象引用。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入 ASG 扩展目录。
2. 将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并到网关配置。
3. 在网关进程环境中设置 `SYNTHCUE_MCP_AUTHORIZATION`，值为完整的 HTTP Authorization 头，例如 `Bearer <SynthCue API Key>`。密钥可在 `https://app.synthcue.com/keys` 创建。
4. 重启或重载网关。

配置中只使用环境变量占位符，不在仓库中保存任何实际凭据。

## 凭据要求

两个对象都需要有效的 SynthCue API 密钥。上游要求 `Authorization: Bearer <API Key>`；缺少、无效或过期的密钥会导致上游返回鉴权错误，适配器会抛出带 `OBJECT_AUTH_REQUIRED` 错误码的异常。其他上游失败抛出 `OBJECT_UPSTREAM_ERROR`，响应结构不符合预期时抛出 `OBJECT_INVALID_RESPONSE`。

## 范围与未实测说明

- 仅暴露只读工具 `list_voices` 和 `get_balance`。`generate_speech`、`render_timeline`、`dub_srt` 会生成内容并涉及计费，未接入；`estimate_tts` 需要调用方提供文本等参数，也没有可独立寻址的结果，未接入。
- 未暴露音频或字幕对象：材料只说明了生成与配音工具，没有提供可用于读取既有音频或字幕的只读工具及其响应结构。
- 未提供搜索能力：现有只读工具没有文档化的查询参数与结果结构，不能可靠实现搜索。
- 本次交付未使用真实 SynthCue 密钥进行联网实测。实现按上游工具名调用并传入空参数对象；若上游实际要求额外参数，会作为上游错误返回。响应优先读取 `structuredContent`，否则解析文本内容中的 JSON；对象数据保留上游原始字段，数组响应会包装为 `{ "items": [...] }`，未按未经证实的字段做进一步映射。
