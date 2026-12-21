# Vaquill AI 法律数据适配器

## 身份与范围

- 适配器 ID：`vaquill-ai-legal-data-d59fc438`。它是本扩展包的标识，不是上游平台名。
- 上游平台：Vaquill AI Legal Data，仓库 `Vaquill-AI/vaquill-mcp`，材料版本 `0.13.0`。
- 上游提供 US、IN、GCC 和印度监管等不同入口；本适配器只接入材料中可核验的 **US** 与 **IN** 远端入口，且只实现可核验的 `law` 对象与跨这两套法律语料的搜索。
- 未声明 `filing`、`regulation`、`api`：节选材料没有给出这些对象的稳定响应 Schema 与可直接读取的真实 ID 示例；不根据猜测生成对象或伪造引用。

## 业务输入

### 搜索

- 入口：`engine`，搜索运行时 ID 为 `gateway.search:vaquill`。
- 输入：
  - `query`：必填，自然语言或法律关键词。
  - `options.recallLimit`：可选，返回候选上限；缺省 10，限制在 1 到 50。
- 行为：同时调用 US 与 IN 上游的 `search` 别名工具，把命中记录转换为 `law` 候选引用。两个上游中任一可用时仍返回成功；全部失败时返回 `{ok:false}`，单源失败且最终没有任何候选时也返回错误，避免把部分失败伪装成空结果。
- 每条结果 `text` 为单行标题与摘要，`ref` 形如：
  - `vaquill-ai-legal-data-d59fc438@law=us:<actId>`
  - `vaquill-ai-legal-data-d59fc438@law=in:<actId>`

### 法律对象 `law`

- 地址格式：`law=us:<actId>` 或 `law=in:<actId>`。
- 完整引用示例：
  - `vaquill-ai-legal-data-d59fc438@law=us:USC_T42_C21_S1983`
  - `vaquill-ai-legal-data-d59fc438@law=in:IND_central_20062`
- 输入：已知 `actId` 的对象地址。已知引用可直接冷启动读取，不依赖先搜索或会话状态。
- 输出：`{ type: "law", data }`，其中 `data` 包含：
  - `jurisdiction`：`us` 或 `in`；
  - `id`：上游记录 ID；
  - `title`：标题或引用名；
  - `text`：上游返回的正文。印度 `fetch` 别名只返回来源链接说明而不是整部法律全文，正文需按 `metadata` 中的官方链接读取；
  - `url`：上游返回的官方或规范链接；
  - `metadata`：上游附加元数据，例如引用、来源、PDF/HTML 链接、状态等。
- 对象读取失败会抛出带 `code` 的错误：
  - `OBJECT_INVALID_REF`：地址不符合 `law=<us|in>:<actId>`；
  - `OBJECT_AUTH_REQUIRED`：上游返回 401、凭据无效或缺失；
  - `OBJECT_NOT_FOUND`：上游返回 404、未知 ID 或无法解析；
  - `OBJECT_READ_FAILED`：网络失败、空响应、非 JSON 或其它上游错误。

## 上游工具与中间转换

| 业务能力 | 私有 MCP 源键 | 上游工具 | 上游端点 | 必要转换 |
| --- | --- | --- | --- | --- |
| 搜索 US 法律 | `vaquill_us_search` | `search` | `https://mcp.vaquill.ai/mcp` | 发送 `{query}`；读取 `structuredContent` 或 `content[0].text` 的 JSON；取 `results`，把 `id` 转为 `law=us:<id>` 引用；清理换行并截断摘要。 |
| 搜索 IN 法律 | `vaquill_in_search` | `search` | `https://in-mcp.vaquill.ai/mcp` | 同上；兼容 `results` 与旧的 `data.results`；把 `id` 转为 `law=in:<id>` 引用。 |
| 读取 US 法律对象 | `vaquill_us_fetch` | `fetch` | `https://mcp.vaquill.ai/mcp` | 解析 `law=us:<actId>`，发送 `{id: actId}`；把 `{id,title,text,url,metadata}` 归一化为 `law` 对象。 |
| 读取 IN 法律对象 | `vaquill_in_fetch` | `fetch` | `https://in-mcp.vaquill.ai/mcp` | 解析 `law=in:<actId>`，发送 `{id: actId}`；把成文法记录的标题、来源链接与元数据归一化为 `law` 对象。 |

说明：

- `index.mjs` 只通过 `ctx.mcp.call` 只读访问上游，不直接访问网络。
- 上游 US 与 IN 的 `search`/`fetch` 是材料中明确存在的一对别名工具；US `search` 覆盖制定法、法规、宪法与法院规则，IN `search` 覆盖印度中央与州立法并在结果中给出 `actId`。
- 适配器不接受调用者先获取内部 ID 再自行拼接参数；搜索直接产出可寻址引用，对象读取直接接受该引用。
- 搜索不预取对象正文；对象读取不顺便预取关联对象或后续页。
- 响应优先读 `structuredContent`，缺失时解析 `content` 文本中的 JSON；`isError` 或解析失败按错误处理，不把工具错误当成对象数据。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入同一扩展包目录并加载。
2. `gateway.yaml` 中四个源均为 `adapter_only: true` 的远端 HTTP MCP 绑定，`extensions.vaquill-ai-legal-data-d59fc438.mcp_sources` 已全部列出并属于 `search.sources`。
3. 部署环境必须设置 `VAQUILL_AUTH`。该环境变量的值应是完整的 HTTP `Authorization` 头内容，例如 `Bearer vq_key_<你的密钥>`。不要把真实密钥写入仓库、gateway.yaml 或 README。
4. 上游远端同时支持 OAuth 2.1，但本包的 `gateway.yaml` 采用静态 `Authorization` 头，因此本适配器部署时需要 Vaquill API key；未在包内实现 OAuth 流程。
5. 如不使用远端而改用上游的 stdio 包，可参考材料中的 `vaquill-mcp@0.13.0`、`VAQUILL_API_KEY` 与 `VAQUILL_JURISDICTION`；本包默认不采用该方式，以免与远端绑定混淆。

## 凭据与计费要求

- 上游 `search`、`fetch` 调用需要有效的 Vaquill 凭据，并按上游计费规则消耗额度；不存在本包内可无凭据直接成功的实际示例。
- 返回 401 或凭据相关错误时，对象读取映射为 `OBJECT_AUTH_REQUIRED`，搜索映射为 `{ok:false,error.kind:"api"}`。
- 印度监管入口 `reg-mcp.vaquill.ai` 额外要求 `reg:read` 权限；本包未绑定该入口，因为节选没有提供其文档 Schema 和可直接验证的文档 ID。

## 未实测情况

- 未使用真实凭据对生产端点执行联网实测；端点、工具名、参数和响应约定依据任务材料中的服务器清单、别名实现、工具描述与配置代码。
- 已按上游别名工具 `search`/`fetch` 的返回结构实现解析，但未逐字段验证生产实时响应，也未实测印度入口在实际账户下的可用性与限额差异。
- 未实测双源同时失败、单源失败且另一源为空、额度不足、429 限流、网络超时以及不同 MCP 客户端返回文本块而非结构化内容等错误路径。
- 未验证网关对所有部署环境都支持将 `env:VAQUILL_AUTH` 作为完整 `Authorization` 头注入；部署时需确认该环境变量实际值包含 `Bearer ` 前缀。
- 未实现和未声明 `filing`、`regulation`、`api` 对象，因此这些对象没有示例引用，也不会在搜索中伪造对应候选。
