# Heurion Clinical Deep Review 单源适配器

## 基本信息

- adapterId：`heurion-clinical-deep-review-eccbd94b`
- 上游：`Heurion Clinical Deep Review`（registry id：`org.heurion/deep-review`）
- 上游 MCP 端点：`https://heurion.org/api/mcp/deep-review`（远端 streamable HTTP）
- 业务领域：临床文稿深度审阅、表格文本核查、PubMed 引用核验、审稿意见处理
- 平台与适配器身份分离：平台为 PubMed / Heurion MCP；适配器身份仅使用上述 adapterId。

本适配器只暴露只读业务对象读取能力，不把上游工具逐个照搬为业务能力，也不提供未经验证的搜索、写入或组合分析能力。

## 业务对象、输入与输出

所有对象地址均为 `对象类型=<id>`，网关会按首个 `@` 分发到本适配器。当前适配器把 `<id>` 统一解释为文稿的 PMCID；示例使用材料中评测语料出现的 PMCID `PMC12118826`。地址中的 id 会先做 URL 解码，并校验为 `[A-Za-z0-9][A-Za-z0-9._:-]{0,127}`。

| 对象类型 | 业务输入 | 业务输出 | 示例地址 |
| --- | --- | --- | --- |
| `review` | PMCID（放在地址 id 中） | 深度审阅结果对象 | `heurion-clinical-deep-review-eccbd94b@review=PMC12118826` |
| `comment` | PMCID | 审阅意见或评论对象 | `heurion-clinical-deep-review-eccbd94b@comment=PMC12118826` |
| `table` | PMCID | 表格及表格文本一致性检查对象 | `heurion-clinical-deep-review-eccbd94b@table=PMC12118826` |
| `slide` | PMCID | 演示文稿或幻灯片内容对象 | `heurion-clinical-deep-review-eccbd94b@slide=PMC12118826` |
| `citation` | PMCID | 文献引用与 PubMed 核验信息对象 | `heurion-clinical-deep-review-eccbd94b@citation=PMC12118826` |
| `document` | PMCID | 被审阅文稿本体对象 | `heurion-clinical-deep-review-eccbd94b@document=PMC12118826` |

每个对象都支持冷启动解析：只要给定上述格式的地址，就会直接调用对应上游读取工具，不依赖之前的搜索、工具列表、会话或对话。调用方不需要先获取内部 ID 再拼接参数，只需要提供包含 PMCID 的完整对象地址。

## 上游工具与中间转换

私有绑定如下：

| 业务对象 | 上游工具 | 网关 source 键 |
| --- | --- | --- |
| `review` | `review` | `heurion_dr_review` |
| `comment` | `comment` | `heurion_dr_comment` |
| `table` | `table` | `heurion_dr_table` |
| `slide` | `slide` | `heurion_dr_slide` |
| `citation` | `citation` | `heurion_dr_citation` |
| `document` | `document` | `heurion_dr_document` |

`index.mjs` 完成以下必要转换：

1. 解析地址：按首个 `=` 拆出对象类型和 id，校验类型属于已声明对象，并对 id 做 URL 解码与格式校验；不合法时抛出 `OBJECT_INVALID_REF`。
2. 参数转换：把 id 转换为上游工具的 `{ pmcid: id }` 参数，再通过 `ctx.mcp.call(tool, { pmcid: id })` 只读调用上游。
3. 错误处理：上游返回 `isError: true` 或调用抛错时，不会把错误文本当作对象返回；消息包含 401、403、鉴权、凭据等特征时抛出 `OBJECT_AUTH_REQUIRED`，包含 404、not found、不存在等特征时抛出 `OBJECT_NOT_FOUND`，其余抛出 `OBJECT_UPSTREAM_ERROR`。
4. 结果解析：优先使用 `structuredContent` 作为对象数据；若为数组则包装为 `{ items: [...] }`。没有 `structuredContent` 时读取 `content` 中的文本：能解析为 JSON 对象或数组则继续校验；不能解析为 JSON 的纯文本则原样包装为 `{ text }`，不伪造字段。
5. 空结果处理：上游返回空对象或无可解析内容时抛出 `OBJECT_NOT_FOUND`，不返回空壳数据。
6. 不预取关联对象，不拼装未经验证的 `links`，不生成翻页链接。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入 ASG 扩展目录。
2. 将 `gateway.yaml` 中的 `search.sources` 和 `extensions` 片段合并进网关配置；`extensions` 键必须保持为 `heurion-clinical-deep-review-eccbd94b`。
3. 重新加载网关。`index.mjs` 是单文件 ESM，无第三方依赖，运行时由网关按 `entry` 加载。
4. 上游使用远端 streamable HTTP，无需本地启动命令；每个原生工具单独绑定一个私有 `adapter_only` source。

## 凭据要求

- 材料中的远端元数据未声明认证方式或请求头，因此 `gateway.yaml` 默认不配置 `headers`，尝试按无凭据公开端点接入。
- 如果实际部署时该端点要求认证，请在对应 source 的 `transport` 下增加请求头，并且只能使用环境变量占位，例如：`Authorization: "env:HEURION_DEEP_REVIEW_TOKEN"`。不要写入真实令牌，也不要使用 YAML 锚点。
- README 不包含任何实际凭据。

## 未实测情况与限制

- 本包未进行真实网络调用验证；示例 PMCID 来自材料中的评测语料，不能保证当前公开端点可匿名读取该文章，也不能保证返回结构与本适配器声明的 schema 完全一致。
- 材料节选未展示上游 MCP 的 `tools/list` 与各工具 `inputSchema`。本适配器依据给定对象标识绑定同名上游工具，并按 PubMed 平台语义把对象 id 作为 `pmcid` 传入；接入前应以实际 `tools/list` 结果核对该工具名和参数字段名，如有差异只需调整 `gateway.yaml` 的 `tool` 或 `index.mjs` 的参数映射。
- 未实现搜索：没有可查证的搜索型上游工具与查询 schema，因此 `provides` 为空数组，未声明 `search_engines`，也未导出 `engine`。
- 未实现关联对象 `links` 与分页：节选未给出稳定关联字段或游标字段，为避免生成不可解析的引用，当前只返回指定对象本身；后续可在确认上游响应字段后，仅基于响应中明确存在的 id 补充 `links`。
- 跨对象组合、筛选、统计与导出不在本适配器职责内，应由 Agent 在获取对象后于 Python 中完成。
