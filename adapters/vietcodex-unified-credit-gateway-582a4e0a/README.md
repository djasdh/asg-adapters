# VietCodex 媒体与文档处理适配器

适配器 ID：`vietcodex-unified-credit-gateway-582a4e0a`

## 上游与地址

- 上游：VietCodex Unified Credit API & MCP Gateway
- 仓库：`vietcodexcom/vietcodex-api-mcp`
- 固定版本：`19b70b116814ceefd54d09c3c2bf6419263fbd1e`
- MCP 地址：`https://api.vietcodex.com/mcp`，传输方式为 Streamable HTTP
- 官方文档入口：`https://api.vietcodex.com/docs`、`https://api.vietcodex.com/llms.txt`

## 对象与上游工具

| 对象 | 地址形式 | 上游工具 | 凭据 |
| --- | --- | --- | --- |
| `api` | `...@api=<参数>` | `estimate_job_cost` | 按上游 README 可免凭据 |
| `audio` | `...@audio=transcribe:<参数>` | `transcribe_audio` | 需要 |
| `audio` | `...@audio=stems:<参数>` | `separate_audio_stems` | 需要 |
| `pdf` | `...@pdf=<参数>` | `extract_pdf_tables` | 需要 |
| `video` | `...@video=<参数>` | `extract_video_hardsub_srt` | 需要 |

`<参数>` 是传给对应上游工具的 JSON 对象，整体做百分号编码，例如在 JavaScript 中使用 `encodeURIComponent(JSON.stringify(args))`。适配器不硬编码上游参数名，而是校验其为 JSON 对象后原样传给工具。部分工具的实际字段名未包含在任务节选中；上例中的 `tool`、`quantity`、`audio_url`、`video_url`、`pdf_url` 仅用于展示编码形式，调用前请用 `tools/list` 或官方文档核对真实参数名和必填项。

PDF 表格不单独建立 `table` 对象：上游没有按 PDF 加表序号独立读取表格的工具，表格只能作为 `extract_pdf_tables` 的结果整体读取，因此嵌在 `pdf` 对象的数据中。`generate_qr_art` 已在网关中按“一个原生工具一个实例”绑定，但未声明为适配器对象。没有发现可搜索的上游工具，故不提供搜索能力。

## 凭据要求

- 免费估算：`estimate_job_cost` 实例没有配置认证头，按上游说明无需 API 密钥。
- 付费媒体与 OCR 工具：使用 `Authorization: Bearer vc_live_...`。`gateway.yaml` 中只写 `env:VIETCODEX_AUTHORIZATION` 占位；部署时把环境变量 `VIETCODEX_AUTHORIZATION` 设为完整的 `Bearer vc_live_<你的密钥>`，而不是只放密钥本身。
- 未提供、也未写入任何实际密钥。不要把密钥提交到仓库。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 放入适配器目录。
2. 将 `gateway.yaml` 的 `search.sources` 和 `extensions` 合并进网关配置。
3. 为需要付费工具的进程设置 `VIETCODEX_AUTHORIZATION`；不设置时免费估算仍可单独使用。
4. 上游超时：免费估算 30 秒，付费工具 300 秒。若作业更长，需要在上游支持范围内调整。

适配器本身无 npm 依赖，直接远程访问 MCP，不需要 `npx` 或本地安装上游包。

## 返回与错误处理

- 优先读取 `structuredContent`；否则读取文本内容并尝试按 JSON 解析；非 JSON 文本包装为 `{ text }`，数组包装为 `{ items }`。
- 上游 `isError` 不作为对象数据返回：认证、额度或权限类信息转为 `OBJECT_AUTH_REQUIRED`，未找到类信息转为 `OBJECT_NOT_FOUND`，其余转为 `OBJECT_UNAVAILABLE`。
- 地址格式、JSON 解析或参数类型错误转为 `OBJECT_INVALID_REF`。
- 缺少可确认的输出 Schema，因此没有生成 `links`，避免构造不可解析的关联引用。

## 未实测与使用限制

- 本次交付在未联网、未调用上游的条件下生成，未实测 `estimate_job_cost` 示例是否能直接成功，也未实测任何付费工具。
- 任务节选只提供了工具名称、用途和计费单位，没有提供各工具的输入 Schema、输出字段、作业时长或异步轮询方式；实现因此采用“地址携带参数 JSON”的方式，没有猜测参数名或响应字段。
- 付费工具每次 `resolve` 都会重新提交一次处理作业，可能再次消耗 credits；适配器没有缓存、去重或作业状态恢复能力。请避免对同一付费地址反复 fetch。
- 所有调用都是只读工具调用，没有调用生成二维码或任何写操作工具；但转写、分离、OCR、字幕提取仍可能按上游计价扣费。
- `estimate_job_cost` 的免费与无凭据行为依据上游 README，而非本次实测。
