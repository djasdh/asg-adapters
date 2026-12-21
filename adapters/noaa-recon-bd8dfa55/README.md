# NOAA Recon 单源适配器（noaa-recon-bd8dfa55）

## 1. 身份与范围

- 适配器 ID：`noaa-recon-bd8dfa55`（manifest `id`、`gateway.yaml` 的 `extensions` 键、对象 ref 前缀均使用该标识）。
- 平台身份：上游为 PyPI 包 `recon-mcp` 0.1.3，MCP 服务名 `io.github.oceanmodeling/recon-mcp`，展示名 “NOAA Recon MCP Server”，通过 `uvx` 以 stdio 运行。
- 业务范围：飓风侦察公开数据，包括侦察飞行任务（missions）、HDOB 飞行层观测、Vortex Data Message（VDM）、SFMR 海面风观测、ATCF 定位（fixes）。
- 本次只读上游，不写入、不导出、不做跨对象分析；跨对象组合与筛选交由 Agent 在 Python 中完成。

## 2. 业务能力

### 2.1 搜索：NOAA 飓风侦察飞行任务

- 入口：`engine`，`id = "gateway.search:noaa-recon-bd8dfa55"`，`name = "noaa-recon-bd8dfa55"`（满足 `id = "gateway.search:" + name`）。
- Manifest 中 `provides: ["search"]`，`search_engines[0].id` 与 `engine.id` 一致。
- 业务输入：
  - `query`：自由文本关键词，例如风暴标识 `AL092024`、名称 `Helene 2024 recon`、飞机编号 `N42RF`。按空白切分为词，对任务列表行做大小写不敏感的“全部包含”过滤。
  - `options.recallLimit`：召回上限，默认 20。
  - `options.signal`：取消信号由网关传入；本实现未额外转发给上游调用，仅沿用 `ctx.mcp.call` 的默认生命周期。
- 业务输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`。
  - `ref` 形如 `noaa-recon-bd8dfa55@flight=<missionId>`，可直接交给 `resolve` 冷启动读取。
  - `text` 为单行任务摘要（missionId、风暴、飞机、时间、标题），已压缩换行并截断到 500 字符。
- 上游工具：`recon_list_missions`，参数 `{ "response_format": "json" }`，由 `ctx.mcp.call` 调用。
- 中间转换：
  1. 读取 MCP 返回的 `structuredContent`，否则解析首个文本内容中的 JSON；上游 `isError` 直接判为失败。
  2. 从响应中提取任务数组（兼容顶层数组，或 `missions` / `results` / `items` / `data` / `files` 字段）。
  3. 从每条记录提取 missionId（候选字段 `mission_id` / `missionId` / `id` / `mission` / `name` / `file` / `filename`）。
  4. 本地按 query 关键词过滤，应用 `recallLimit`，生成 flight 引用。
- 错误输出：`{ ok: false, latencyMs, error: { kind: "api", message } }`，不抛出工具错误内容作为候选。

### 2.2 对象读取

`resolve(address, _options, ctx)` 只读取一个对象或该对象的一页内嵌集合；`address` 支持网关传入的 `type=...` 形式，也兼容带适配器前缀的完整 ref。

| 对象 type | ref 格式 | 业务含义 | 上游工具与参数 | 中间转换与输出 | links |
| --- | --- | --- | --- | --- | --- |
| `flight` | `noaa-recon-bd8dfa55@flight=<missionId>` | 单次侦察飞行任务元数据 | `recon_get_mission`，`{ mission_id, response_format: "json" }` | 在响应中定位 mission 对象（兼容顶层对象、`mission` 字段、`missions` 数组或数组响应），补齐 `mission_id`；找不到抛 `OBJECT_NOT_FOUND` | `observation`、`message`、`sfmr`；若元数据含风暴标识（或可从 missionId 中的 `AL/EP/CP/...` 形态提取），追加 `fix` |
| `observation` | `noaa-recon-bd8dfa55@observation=<missionId>` | 该架次 HDOB 观测页，记录内嵌 `data` | `recon_get_hdob`，`{ mission_id, response_format: "json" }` | 要求上游返回 JSON 对象或数组；数组包装为 `{ mission_id, records, count }`，对象原样展开并附 `mission_id`；空值或纯文本非结构化响应抛 `OBJECT_NOT_FOUND` | `flight` |
| `message` | `noaa-recon-bd8dfa55@message=<missionId>` | 该架次 Vortex Data Message | `recon_get_vdm`，`{ mission_id, response_format: "json" }` | 同 observation 的规范化逻辑 | `flight` |
| `sfmr` | `noaa-recon-bd8dfa55@sfmr=<missionId>` | 该架次 SFMR 海面风观测页 | `recon_get_sfmr`，`{ mission_id, response_format: "json" }` | 同 observation 的规范化逻辑 | `flight` |
| `fix` | `noaa-recon-bd8dfa55@fix=<stormId>` | 该风暴的 ATCF 定位集合页，记录内嵌 `data` | `recon_get_fixes`，`{ storm_id, response_format: "json" }` | 数组直接包装为 `{ storm_id, fixes, count }`；若对象下含 `fixes` / `records` / `data` / `items` 数组则统一提升到 `fixes` 并补 `count` | 无 |

说明：

- 不批量预取关联对象；`links` 只给出可寻址引用、文案与可选版本，由调用方按需解析。
- 所有对象均可用已知 ref 冷启动读取，不依赖先前的搜索、会话或工具列表。
- `fix` 的 ref 使用风暴标识而不是 missionId；`flight` 的 `links.fix` 仅在能从任务元数据或 missionId 确定风暴标识时提供，避免生成不可解析引用。

## 3. 上游工具与网关绑定

`gateway.yaml` 中为每个原生工具单独绑定一个 `adapter_only` 实例，全部使用同一真实启动方式：

- 传输：`stdio`
- 命令：`uvx`
- 参数：`recon-mcp@0.1.3`（与 `server.json` 的 PyPI 包标识、版本和 `runtimeHint: uvx` 一致）
- 超时：30000 ms

| 网关 source 键 | 上游工具 | 用途 |
| --- | --- | --- |
| `noaa_recon_list_missions` | `recon_list_missions` | 搜索候选任务 |
| `noaa_recon_get_mission` | `recon_get_mission` | 读取单个 flight |
| `noaa_recon_get_hdob` | `recon_get_hdob` | 读取 observation（HDOB） |
| `noaa_recon_get_vdm` | `recon_get_vdm` | 读取 message（VDM） |
| `noaa_recon_get_sfmr` | `recon_get_sfmr` | 读取 sfmr |
| `noaa_recon_get_fixes` | `recon_get_fixes` | 读取 fix（ATCF 定位） |

`extensions` 键严格为 `noaa-recon-bd8dfa55`，`mcp_sources` 列出全部 6 个绑定，无重复且均存在于 `search.sources`。

## 4. 部署

1. 在网关中加载 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 片段。
2. 运行环境需安装 `uv`/`uvx`，且允许首次从 PyPI 拉取 `recon-mcp@0.1.3`；不需要 Node 依赖或额外 npm 包。
3. 网关进程需能通过网络访问 NOAA 公共侦察数据源（由上游 `recon-mcp` 自行访问）。
4. 若实际环境使用自定义包索引，可在网关环境中配置 `UV_INDEX_URL` 等标准 `uv` 环境变量；本适配器不设置任何自定义环境变量，也不包含实际凭据。

## 5. 凭据要求

- 预期为 NOAA 公开数据，无需 API Key 或登录凭据；`gateway.yaml` 中未声明 `env:NAME` 密钥占位。
- 若上游实际访问受限资源并返回鉴权错误，适配器不会伪造数据：搜索返回 `ok: false` 的 `api` 错误，对象读取抛出上游错误。此时需由部署方补齐凭据，本文件不包含任何实际凭据值。

## 6. 错误处理与约束

- `index.mjs` 为单文件 ESM，无第三方依赖，仅通过 `ctx.mcp.call` 只读访问上游。
- `resolve` 对非法地址抛 `OBJECT_INVALID_REF`，对明确缺失/不可解析的对象抛 `OBJECT_NOT_FOUND`，上游 `isError` 或传输异常直接抛出错误。
- 搜索运行时不抛异常，统一返回 `{ ok, latencyMs, results | error }`。
- 每个函数圈复杂度控制在 7 以内，未使用规则抑制，未复制上游实现代码。

## 7. 未实测与证据局限

- 本次输入材料包含 `server.json`（服务名、描述、PyPI 包 `recon-mcp@0.1.3`、`runtimeHint: uvx`、stdio 传输）以及仓库目录中 `servers/recon-mcp` 的模块清单（`missions.py`、`hdob.py`、`vdm.py`、`sfmr.py`、`fixes.py` 等），但**未包含这些工具的具体函数签名、参数 Schema 与响应样例**。
- 因此，上游工具名（`recon_*`）、参数名（`mission_id`、`storm_id`、`response_format`）以及响应字段包装方式，是依据同仓库其他 NOAA MCP 服务的命名约定（`<server>_<verb>_<noun>`、可选 `response_format: "json"`）和模块职责推断的，**未经实际联网调用验证**。部署前应以实际 `recon-mcp@0.1.3` 的 `tools/list` 与返回样例复核 `TOOL` 常量、参数名和响应解析；若不一致，仅需调整 `index.mjs` 顶部的 `TOOL` 映射与字段候选数组，不需改动业务对象语义。
- manifest 与 README 中的 missionId（如 `20240926H1_AL092024_N42RF`）与 stormId（`AL092024`）示例用于展示 ref 编码格式与真实世界 ATCF/侦察文件标识形态；因未联网实测，不能保证该示例在当前上游存档中必然可读。实际候选 ref 应以搜索运行时的返回为准。
- 未执行端到端启动测试：未验证 `uvx recon-mcp@0.1.3` 的最终控制台脚本名、上游是否严格支持 `response_format: "json"`、上游对不存在任务的错误形态（`isError` 文本或 JSON 空对象），以及 missionId 中是否含需 URL 编码的字符（实现已统一用 `encodeURIComponent` 生成 ref 并在解析时解码）。
- 搜索的 `options.signal` 目前未显式传递给 `ctx.mcp.call`，因为材料未给出该调用支持取消选项的签名；如需严格取消，应在确认网关调用签名后补充。
