# Jurixia 单源适配器（jurixia-de98a3b9）

## 1. 身份与业务范围

- 适配器 ID：`jurixia-de98a3b9`。
- 上游：Jurixia 远程 MCP，Streamable HTTP，地址为 `https://jurixia.com/mcp`。
- 业务对象：`law`（瑞典成文法）和 `citation`（成文法引注核查结果）。
- 搜索能力：`gateway.search:jurixia-de98a3b9`，只检索瑞典成文法。
- 平台身份与适配器身份分离：上游服务名是 Jurixia，所有对象地址和网关扩展键都使用 `jurixia-de98a3b9`。

未提供 `bill` 对象。因为 Jurixia 材料中没有可用的法案检索工具，也没有给出法案标识格式或可验证的示例 ID；`get_proposition` 只能读取已知法案，不能安全地产生冷启动定位，因此不伪造引用。

## 2. 业务输入

### 2.1 搜索

调用搜索运行时，传入：

- `query`：必填字符串，表示法律主题、法规名称或条款线索。
- `options.recallLimit`：可选正整数，表示最多返回的候选数。适配器限制在 1 到 50，缺省为 10。
- `options.signal`：网关搜索选项；当前 MCP 调用契约未暴露取消参数，适配器只检查调用结果，不主动使用该字段。

搜索结果只返回候选引用，不预读法令正文。

### 2.2 对象读取

- `jurixia-de98a3b9@law=<SFS编号>`
  - 例如 `jurixia-de98a3b9@law=2003:376`。
  - SFS 编号必须符合 `YYYY:NNN` 形式；冷启动时直接读取，不依赖之前的搜索。
- `jurixia-de98a3b9@citation=<待核查引注>`
  - 例如 `jurixia-de98a3b9@citation=Sambolagen (2003:376) 3 §`。
  - 等号后的完整字符串作为一条引注送给上游核查，允许空格、括号和 `§`。

## 3. 业务输出

### 3.1 搜索输出

成功时返回：

- `ok: true`。
- `latencyMs`：本次调用的毫秒数。
- `results`：数组，每项包含：
  - `ref`：形如 `jurixia-de98a3b9@law=2003:376` 的可解析引用。
  - `text`：单行候选说明，由上游结果中的法令编号、标题和摘要拼接而成。

上游没有返回可识别 SFS 编号的条目会被跳过，避免生成无法解析的引用。重复 SFS 只保留第一次出现的结果。没有候选时返回空数组，不把错误当作候选。

失败时返回：

- `ok: false`。
- `latencyMs`。
- `error.kind`：固定为 `api`。
- `error.message`：上游错误或本地校验错误的原因。

### 3.2 对象输出

- `law` 成功时返回 `{ type: "law", data }`，`data` 是上游 `get_law` 返回的对象结构，保留原有字段，不裁剪、不翻译、不把章节拆成额外业务对象。
- `citation` 成功时返回 `{ type: "citation", data }`，`data` 是上游 `validate_citations` 返回的核查结果；如果上游返回数组，则包装为 `{ citation, results }`。
- 读取失败抛出错误，并携带以下代码之一：
  - `OBJECT_INVALID_REF`：地址格式不合法。
  - `OBJECT_AUTH_REQUIRED`：缺少令牌、令牌失效、无订阅或 OAuth 连接过期。
  - `OBJECT_NOT_FOUND`：上游明确表示法令不存在。
  - `OBJECT_UPSTREAM_ERROR`：其他上游错误或返回结构不可用。

当前两个对象均不附加 `links`。它们不预取修正案、判例、准备性文件或欧盟法。

## 4. 上游工具与中间转换

| 业务入口 | 上游工具 | 发送的最小参数 | 转换说明 |
| --- | --- | --- | --- |
| `engine.runtime.search` | `search_law` | `{ query: <单行查询> }` | 从上游结果数组中提取条目；从 `sfs`、`sfs_number`、`sfsNumber`、`identifier`、`id`、`citation`、`title`、`name` 等字段中识别 `YYYY:NNN`；生成 `law=` 引用和单行说明。 |
| `resolve` 的 `law=` 地址 | `get_law` | `{ sfs: <YYYY:NNN> }` | 直接把 SFS 编号送给上游，要求返回对象；不先搜索，不取候选首项。 |
| `resolve` 的 `citation=` 地址 | `validate_citations` | `{ citations: [<引注>] }` | 把地址中的完整引注作为单元素数组提交；保留上游核查结果。 |

响应解析顺序：先检查 MCP `isError`，再把 `structuredContent` 作为载荷；如果没有，则读取文本内容并尝试 JSON 解析；无法解析的文本包装为 `{ text }`。搜索只识别结构化结果或其常见数组包装；如果上游仅返回非 JSON 的说明文字，搜索会返回空结果。

## 5. 部署

1. 将本扩展包放入 ASG 的扩展目录，保持文件名为 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和 `README.md`。
2. 把 `gateway.yaml` 中的 `search.sources` 条目合并到网关搜索源配置，把 `extensions.jurixia-de98a3b9` 合并到扩展配置。
3. 三个原生工具各自绑定一个私有 `adapter_only` 实例，全部列入 `extensions.jurixia-de98a3b9.mcp_sources`，不使用 YAML 锚点。
4. 远端传输方式为 `http`，地址为 `https://jurixia.com/mcp`，超时为 30000 毫秒。
5. 重启或重载网关，使搜索源和扩展生效。

## 6. 凭据与账号要求

- Jurixia 需要有效订阅，不支持匿名读取；未发现无需凭据即可成功读取的公开接口。
- 认证方式为 OAuth 2.0 或 Bearer API key。网关配置采用 Bearer 头的环境变量占位符 `Authorization: "env:JURIXIA_API_KEY"`。
- 部署时设置环境变量 `JURIXIA_API_KEY`。若网关按原值发送该头，其值应写成 `Bearer <Jurixia API key>`；如果部署平台会自动补充 `Bearer ` 前缀，则只填 API key。不要把真实密钥写入本包或仓库。
- API key 可在 Jurixia 的连接页面生成；OAuth 连接通常有 30 天有效期。网关模式优先使用 Bearer key，以避免交互式 OAuth 流程不可用。
- 上游若返回 `missing_token`、`token_revoked`、`connection_expired`、`no_plan`、`account_inactive` 或 401，`resolve` 会映射为 `OBJECT_AUTH_REQUIRED`；搜索会返回 `ok: false` 和上游错误信息。

## 7. 未实测与限制

- 本次交付没有连接真实 Jurixia 服务，也没有可用凭据，因此未实测上述工具调用、认证头、返回字段和配额。
- 材料只给出了工具名称与用途说明，没有包含上游输入 Schema。实现按工具描述采用了最小参数约定：`search_law` 使用 `query`，`get_law` 使用 `sfs`，`validate_citations` 使用 `citations` 数组。正式部署前应通过上游工具 Schema 核对这些参数名，以及 `search_law` 是否能按 SFS 编号命中。
- `get_law` 的返回可能是法令对象或其包装对象；适配器只要求返回非数组对象，不假设具体字段。若上游把法令只放在文本内容中而非 JSON 中，`resolve` 可能得到 `{ text }` 包装，需根据真实响应调整解析。
- `validate_citations` 的业务定位是检查引注或文档中的引注；当前实现按“一次核查一条引注”调用。如果实际 Schema 要求整段文本或不同字段名，需要只修改该调用的参数映射，不改变 `citation=` 地址语义。
- 未实现法案对象，也未实现段落、修正案、判例、欧盟法或监视列表对象；这些能力需要额外 Schema 和可验证的引用格式后再扩展。
- 搜索只返回候选，不读取候选正文；不同候选之间的关系、筛选、排序和分析由调用方决定。
