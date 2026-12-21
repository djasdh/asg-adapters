# Citation Doctor 单源适配器（citation-doctor-6cae3c5f）

## 1. 范围与身份

- 上游：Citation Doctor MCP，注册表名 `io.github.CatfishOteil/citation-doctor`，仓库 `CatfishOteil/citation-doctor`，注册表版本 `0.3.2`，PyPI 包 `citation-doctor` 版本 `0.3.1`。
- 上游唯一业务工具：`check_citations`。它从文档文本或显式 URL 列表中提取 http/https URL，逐个请求并给出解析裁决（`live` / `moved` / `dead` / `blocked` / `unreachable`）及汇总计数。
- 本适配器只对外提供两个对象读取能力：`citation`（单个 URL 的检查结果）与 `document`（一段文档文本的整体检查报告）。上游没有检索、列表或浏览接口，因此不声明 `provides: ["search"]`，也不提供搜索候选。
- 适配器身份 `citation-doctor-6cae3c5f` 与上游托管平台身份分开；调用方只使用本适配器的 ref，不接触上游内部标识。

## 2. 业务输入

### citation

- ref 格式：`citation-doctor-6cae3c5f@citation=<percent-encoded URL>`。
- 业务输入就是一个待核查的 http/https URL，直接 percent-encode 后放入 ref；不需要先取任何内部 ID。
- 示例：`citation-doctor-6cae3c5f@citation=https%3A%2F%2Fexample.com%2F`（解码后为 `https://example.com/`）。
- 地址中 URL 为空、百分号编码非法、或不是 `http://` / `https://` 开头时返回 `OBJECT_INVALID_REF`。

### document

- ref 格式：`citation-doctor-6cae3c5f@document=<percent-encoded document text>`。
- 业务输入是一段 UTF-8 文档文本（Markdown、纯文本等）；全文 percent-encode 后放入 ref，由适配器解码并作为 `document_text` 交给上游。上游会自行提取、去重并检查其中的所有 http/https URL。
- 示例：`citation-doctor-6cae3c5f@document=See%20https%3A%2F%2Fexample.com%2F%20and%20https%3A%2F%2Fwww.python.org%2F`（解码后为 `See https://example.com/ and https://www.python.org/`）。
- 空文本或非法编码返回 `OBJECT_INVALID_REF`。
- 不暴露上游的 `document_path` 参数：它指的是 MCP 服务端主机上的文件路径，不是调用方本地文件，不适合作为可寻址业务输入。

## 3. 业务输出

### citation

`resolve` 返回 `type: "citation"`，`data` 字段：

- `url`：被检查的原始 URL。
- `status`：HTTP 状态码，或 `null`（无法完成请求时）。
- `verdict`：`live` / `moved` / `dead` / `blocked` / `unreachable`。
- `final_url`：`moved` 时的重定向后地址，否则 `null`。
- `error`：仅当上游给出失败原因时出现。
- 顶层 `links.final`：仅当 `verdict` 为 `moved` 且 `final_url` 是 http/https URL 时出现，指向重定向后 URL 的 `citation` ref，不预取该对象。

### document

`resolve` 返回 `type: "document"`，`data` 字段：

- `tool`、`version`、`source`：上游报告的元信息（`source` 为 `document_text`）。
- `urls_checked`：检查到的唯一 URL 数量。
- `summary`：各裁决计数，例如 `{ "live": 2, "dead": 1 }`。
- `results`：逐 URL 的结果数组，每项含 `url`、`status`、`verdict`、`final_url`、可选 `error`；此外适配器为每项附加 `ref`（该 URL 的 `citation` ref），若该行 `moved` 且 `final_url` 合法则附加 `final_ref`。这些 ref 均可独立冷启动解析，适配器不会预取。

## 4. 上游工具与必要的中间转换

- 唯一上游调用：`ctx.mcp.call('citation_doctor_check_citations', args)`，对应网关绑定的上游工具 `check_citations`。
- `citation` 读取：将解码后的 URL 组装为 `{ urls: [url] }` 调用上游；从返回的 `results` 中找到 `url` 完全相同的行，规范化后返回。若结果中不存在该 URL，抛出 `OBJECT_NOT_FOUND`。
- `document` 读取：将解码后的文本组装为 `{ document_text: text }` 调用上游；校验报告结构后返回，并为每行附加可解析的 `citation` ref。
- 不传 `timeout_seconds`，沿用上游默认值 12 秒。
- 响应解析：优先使用 `structuredContent`；缺失时解析 `content[0].text` 的 JSON。校验 `results` 为数组、`summary` 为对象，并逐条校验 `url` 与 `verdict` 枚举。
- 忽略非业务内容：上游成功响应中可能附带第二个文本块以及 `_meta["jv/membership"]`（JV 会员推广/请愿内容），适配器只读取报告本身，不将其作为对象、字段或业务能力。
- 上游 `isError`、结构无效、`verdict` 非法或记录缺字段时直接抛错，不把错误包装成对象。

## 5. 错误处理

- `OBJECT_INVALID_REF`：地址不是字符串、未知对象前缀、百分号编码非法、URL 非 http/https、document 文本为空。
- `OBJECT_NOT_FOUND`：`citation` 检查报告中没有与请求 URL 匹配的结果行。
- 其他上游调用错误或响应解析错误：抛出普通 `Error`，由网关按失败处理。

## 6. 关联与分页

- 上游一次调用返回完整报告，没有分页，因此不提供 `links.next` / `links.prev`。
- 关联仅通过 `links.final`（`citation`）以及 `results[].ref`、`results[].final_ref`（`document`）表达，均指向可独立解析的 `citation` ref，不预取。

## 7. 部署与凭据要求

- `gateway.yaml` 使用免费自托管包通过 stdio 启动：`uvx --from citation-doctor==0.3.1 citation-doctor-mcp`。运行环境需要安装 `uv`/`uvx` 与 Python 3，且 MCP 服务进程需要出站网络，因为上游检查 URL 时会向被检查地址发起 HTTP `HEAD`/`GET` 请求。
- 自托管路径不需要 API key、账号、支付凭据或任何环境变量密钥。
- 上游另提供远端 `https://mcp.twodollarshelf.com/mcp`，运行在 Base Sepolia 测试网，通过 x402 按次收取测试网 USDC（每次检查 2.00 美元，需先提高客户端默认 1 美元的单笔上限）。该远端需要支付能力/凭据，本适配器未采用。
- 网关超时设为 `120000` 毫秒，以覆盖多 URL 并发检查时上游默认单请求 12 秒超时的最坏情况。

## 8. 未实测情况与限制

- 本适配器未在当前环境中实际执行网关加载、`uvx` 安装或真实网络调用；实现依据上游仓库源码、README、`mcp-tools-list.json`、`server.json` 及仓库内的运行记录（`test-run.json`、`intercept-proof-run-Dec2026.json`）。
- 上游裁决是检查时刻的 HTTP 观测：`blocked` 表示站点拒绝检查、不等于页面已死；`unreachable` 表示检查未能完成、不等于已死；二者都不会被当作 `live`。
- 上游只验证 URL 是否可达，不验证页面内容是否支持引用该来源的论断。
- `document` ref 将全文 percent-encode 放入地址，适合短文档；长文档会产生很长的 ref，可能受平台地址长度限制，此时可拆分文档或改用 `citation` 逐个查询。上游托管层声明的 40 URL / 1 MB 限制属于托管服务，自托管路径未见同等硬限制，但实际仍受部署环境与网关约束。
- 付费、x402 结算、JV 会员注册/请愿等流程均未实现，也不应通过本适配器触发。
