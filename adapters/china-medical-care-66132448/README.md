# 中国医疗关怀 MCP 单源适配器

本扩展包把上游 China Medical Care MCP 中可由文档确认的只读能力整理为业务对象与一个指南搜索入口。平台身份为中国医疗关怀 MCP，适配器身份固定为 `china-medical-care-66132448`；所有对外引用均使用适配器身份，不把上游工具直接暴露为业务对象。

## 一、业务输入与输出

### 1. `hospital-directory`

- 业务输入：可选的 `city`、`specialty`、`region`、`has_precision_ward`、`limit`。这些参数作为地址查询串传入，例如 `...@hospital-directory?city=Beijing&limit=10`。
- 输出：`{ type: "hospital-directory", data }`，`data` 为上游 `lookup_partner_hospitals` 的原始结构化结果，医院结果行内嵌在 `data` 中，不生成缺少详情接口支持的逐医院引用。
- 上游工具：`lookup_partner_hospitals`。
- 必要转换：解析地址查询串；把 `has_precision_ward` 的 `true/false/1/0` 转为布尔值；把 `limit` 校验为正整数；其余参数保持原值。

### 2. `cost-benchmark`

- 业务输入：可选的 `procedure`、`category`、`city`。无参数时读取完整基准集合。
- 输出：`{ type: "cost-benchmark", data }`，`data` 为上游 `estimate_china_4tier_medical_cost` 的原始结构化结果。
- 上游工具：`estimate_china_4tier_medical_cost`。
- 必要转换：解析查询串并仅向上游传递实际出现的筛选参数；不计算、不合并费用区间。

### 3. `precision-platforms`

- 业务输入：无。
- 输出：`{ type: "precision-platforms", data }`，`data` 为上游 `get_precision_oncology_platforms` 的原始结构化结果。
- 上游工具：`get_precision_oncology_platforms`。
- 必要转换：无，直接读取。

### 4. `guide-toc`

- 业务输入：无。
- 输出：`{ type: "guide-toc", data }`，`data` 为上游 `list_guide_sections` 的原始结构化结果。
- 上游工具：`list_guide_sections`。
- 必要转换：无，直接读取。

### 5. `guide-hit`

- 业务输入：`query`、`rank`、可选的 `k`。`query` 为指南检索关键词，`rank` 为从 0 开始的命中名次，`k` 为检索数量，默认 10，最大 50。
- 输出：`{ type: "guide-hit", data }`，`data` 为 `search_guide` 第 `rank` 条原始命中记录。
- 上游工具：`search_guide`。
- 必要转换：解析并校验检索词、名次和数量；重新以同一 `query` 和 `top_k=k` 调用上游，取指定名次的命中。该引用是查询寻址的检索命中，不是稳定不变的章节 ID。

### 6. `freshness`

- 业务输入：无。
- 输出：`{ type: "freshness", data }`，`data` 为上游 `get_content_freshness` 的原始结构化结果。
- 上游工具：`get_content_freshness`。
- 必要转换：无，直接读取。

## 二、搜索能力

- 搜索引擎标识：`gateway.search:china-medical-care-66132448`。
- 搜索运行时 `engine.name`：`china-medical-care-66132448`。
- 业务输入：自然语言查询词，例如“来华就医签证 S1 S2”“CAR-T 治疗流程”“PET-CT 检查准备”。
- 输出：`{ ok, latencyMs, results }`；每条候选为单行文本和 `china-medical-care-66132448@guide-hit?query=...&rank=...&k=...` 引用。
- 上游工具：`search_guide`。
- 必要转换：把 `options.recallLimit` 规范化为 `top_k`，限制在 1 到 50；从上游结果中提取命中数组，生成可再次冷启动读取的名次引用；把标题、摘要、标识和来源 URL 合并为单行文本，避免换行拆成多个候选。
- 失败时返回 `{ ok: false, latencyMs, error: { kind: "api" | "invalid", message } }`。

## 三、未提供的能力及原因

- 未提供逐医院对象或 `get_hospital_detail`：现有证据只说明该工具提供城市医疗概况或医院类别指导，没有给出可直接读取单个医院的参数契约，因此不把目录行伪装成独立对象。
- 未提供 `get_guide_section` 章节对象：现有材料没有给出任何可核验的 `section_id` 实例值，不能伪造示例或章节 ID。指南全文章节读取暂由上游或人工方式补充；本适配器只提供目录与可重跑的搜索命中。
- 未提供肿瘤资料清单、签证规则、用药规则、就医行程规划等对象：这些工具的业务主题可识别，但现有节选未完整给出参数名、必填性和响应结构，无法可靠实现。
- 未实现跨对象组合、费用比较、筛选分析或导出：这些应由 Agent 在 Python 中基于各对象的原始 `data` 完成。

## 四、部署方式

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 与 `README.md` 放入扩展包目录。
2. 将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并进网关配置；扩展键保持为 `china-medical-care-66132448`，不要改写连字符。
3. 网关通过远程 Streamable HTTP 访问 `https://www.chinamedical.care/mcp`。本包不启动本地桥接进程，不使用 npm 启动命令。
4. 六个私有 `mcp_sources` 均设置 `adapter_only: true`，每个上游原生工具单独绑定一个来源实例。

## 五、凭据要求

- 上游文档声明为零 API Key、只读、无状态远程 MCP；本包不要求额外环境变量或密钥，也未在 `gateway.yaml` 中写入任何凭据。
- 如部署环境对公网访问有限制，需要自行确保运行网关的节点能够访问 `https://www.chinamedical.care/mcp`。
- 如果上游将来改为需要认证，错误文本包含认证、未授权、401、403 或 API Key 等信号时，对象读取会抛出 `OBJECT_AUTH_REQUIRED`；此时需要按上游最新要求配置网关凭据，本包不预置凭据。

## 六、未实测情况与风险

- 本次交付未实际调用上游 MCP，所有示例地址、搜索候选生成和响应解析均未做在线验证。
- 假设上游成功响应优先提供 `structuredContent`，否则提供可解析为 JSON 的文本内容；若上游返回纯文本或非 JSON 文本，读取会失败并报错，不会伪造数据。
- `hospital-directory`、`cost-benchmark` 的无参数示例依赖上游允许空筛选读取全量或默认集合；若上游实际要求至少一个筛选条件，需要调整示例和参数约束。
- 指南搜索命中数组假设位于数组本身或 `results`、`hits`、`items`、`sections`、`matches` 字段之一；候选文本从常见的标题、摘要、标识和 URL 字段提取。字段名或层级变化时搜索仍可能成功返回空候选，或文本内容不完整。
- `guide-hit` 的名次引用会在读取时重新执行同一搜索；上游内容或排序变化时，同一引用可能对应不同命中。它适合可重复检索，不应被当作长期稳定的章节永久链接。
- 费用与医疗信息仅是指示性基准，不构成临床诊断、处方或医院正式报价。
@@
