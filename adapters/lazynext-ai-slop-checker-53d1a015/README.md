# Lazynext AI Slop Checker 适配器说明

- **适配器 ID**：`lazynext-ai-slop-checker-53d1a015`
- **上游平台**：`https://slop-checker.lazynext.com/mcp`（远程 MCP，Streamable HTTP，JSON-RPC 2.0；上游不支持 GET/SSE，只接受 POST）
- **职责边界**：只读、无状态、不写上游、不保存扫描历史；一次 `resolve` 只完成一个业务对象的读取或一次确定性检测。跨输入组合、批量比较、筛选和导出由 Agent 自行多次调用后处理。
- **未提供搜索**：上游 MCP 没有查询/搜索工具；`list_rules` 是完整清单读取，不是候选搜索，因此没有声明 `provides:["search"]`，也没有伪造搜索索引。
- **未提供 Access Token 对象**：上游文档明确“Free, no API key”，且 MCP 没有令牌资源；任务标签里的 `access-token` 未落成空壳对象。
- **`api` 对象**：对应任务标签里的 `API`，表示调用上游扫描 API 得到的文本/HTML 检测报告。

## 地址与编码

所有对象地址格式为：

```text
lazynext-ai-slop-checker-53d1a015@<type>=<value>
```

`value` 中需要传入文本、HTML、JSON 数组时，使用 URL 查询串编码。浏览器/Node 可用 `encodeURIComponent`；Python 可用 `urllib.parse.quote` 或 `urllib.parse.urlencode`。查询参数只接受下文列出的名称，未知参数或重复参数会被判为 `OBJECT_INVALID_REF`。

## 业务对象

### 1. `api`：文本或 HTML 检测报告

**业务输入**

- 文本模式：`api=text?text=<urlencoded-text>[&profile=default|strict|lenient][&rewrite=true]`
  - `text`：要检测的纯文本，必填且非空。
  - `profile`：严重度档位，可选，仅允许 `default`、`strict`、`lenient`。
  - `rewrite`：仅文本模式可用，可选布尔值；为 `true` 时把上游安全改写结果一并放入报告的 `rewrite` 字段。
- HTML 模式：`api=html?html=<urlencoded-html>[&profile=default|strict|lenient]`
  - `html`：要检测的 HTML 文档字符串，必填且非空。

**上游工具与中间转换**

- 文本模式调用 `scan_text`；HTML 模式调用 `scan_html`。
- 适配器解析 `text?` / `html?` 前缀和查询串，校验允许参数，转换为 MCP 工具参数 `{text, profile?, rewrite?}` 或 `{html, profile?}`。
- 读取 `structuredContent`；若不存在则解析 `content[0].text` 的 JSON。
- 校验报告至少包含 `engine`、`version`、`score`、`verdict`、`clean`、`matches`、`categories`，否则报上游格式错误。

**业务输出**

返回 `{type:"api", data: ScanReport}`。`ScanReport` 含 `engine`、`version`、`input`、`score`（0–100）、`verdict`（`clean|light|moderate|heavy`）、`clean`、`matches`、`categories`；文本模式传入 `rewrite=true` 时还含 `rewrite`。

**示例**

```text
lazynext-ai-slop-checker-53d1a015@api=text?text=We%20should%20utilize%20this%20tool.
lazynext-ai-slop-checker-53d1a015@api=html?html=%3Ch1%3EHello%20world%3C%2Fh1%3E%3Cp%3EThis%20is%20a%20test.%3C%2Fp%3E
```

### 2. `project`：内联项目扫描报告

**业务输入**

`project=scan?files=<urlencoded JSON array>[&topFiles=1..25][&profile=default|strict|lenient]`

- `files`：必填，URL 编码后的 JSON 数组字符串；数组元素只能包含 `name` 和 `text`，且都非空。上游限制最多 25 个文件、单文件 32 KiB、总计 128 KiB；`name` 是相对文件标签，如 `README.md`、`src/app.js`。
- `topFiles`：可选，1–25 的整数；上游默认 10。
- `profile`：可选，`default|strict|lenient`。
- 该对象只接受内联 `files`，不提供 `dir`：托管 MCP 入口不具备本地文件系统访问能力，不能把本地目录路径交给远端。

**上游工具与中间转换**

- 调用 `scan_project`，参数为 `{files, topFiles?, profile?}`。
- 适配器先从查询串取出 `files` 字符串并 `JSON.parse`，做基本结构校验（1–25 项、每项仅 `name`/`text`、二者非空），然后原样传给上游；文件大小、文件类型和命名细节由上游最终校验。
- 校验报告含 `engine`、`version`、`summary`、`files`、`topFiles`、`categories`。

**业务输出**

返回 `{type:"project", data: ProjectReport}`。`summary` 提供扫描文件数、命中文件数、跳过文件数、总命中、总积分、分数和结论；`files` 是逐文件结果；`topFiles` 是按积分排序的重点文件；`categories` 是汇总分类。

**示例**

```text
lazynext-ai-slop-checker-53d1a015@project=scan?files=%5B%7B%22name%22%3A%22README.md%22%2C%22text%22%3A%22We%20should%20utilize%20this%20tool.%22%7D%5D
```

构造方式：

```python
import json, urllib.parse
files = [{"name": "README.md", "text": "We should utilize this tool."}]
files_param = json.dumps(files, ensure_ascii=False, separators=(",", ":"))
ref = (
    "lazynext-ai-slop-checker-53d1a015@project=scan?"
    + urllib.parse.urlencode({"files": files_param})
)
```

### 3. `judge`：审查清单报告

**业务输入**

- `judge=text?text=<urlencoded-text>[&mode=audit|critique|craft-floor|polish|harden|distill]`
- `judge=html?html=<urlencoded-html>[&mode=...]`
- `judge=files?files=<urlencoded JSON array>[&mode=...]`

`text`、`html`、`files` 三种输入互斥，每次 ref 只能选一种；`mode` 可选，未提供时使用上游默认 stance。`files` 的结构和限制与 `project` 对象相同。

**上游工具与中间转换**

- 调用 `judge`，文本/HTML 分别传入 `{text, mode?}` 或 `{html, mode?}`；文件传入 `{files, mode?}`。
- 适配器校验输入模式与允许的 stance 枚举，解析 `files` JSON 后调用上游。
- 校验报告含 `engine`、`version`、`input`、`mode`、`scan`、`fiveQuestionReview`、`craftFloor`、`craftFloorMet`、`refusalScaffolds`、`summary`。

**业务输出**

返回 `{type:"judge", data: JudgeReport}`。包含五问审查、工艺底线检查、需要人工复核的项目、拒绝生成时的脚手架文本，以及机器可判定的 `summary.verdict`（`PASS`、`REVIEW`、`REFUSE`）。 stance 只改变检查顺序和 objections 权重，不改变底层检测结果。

**示例**

```text
lazynext-ai-slop-checker-53d1a015@judge=text?text=We%20should%20utilize%20this%20tool.&mode=audit
```

### 4. `rules`：规则清单

**业务输入**

固定为 `rules=all`，无其他参数。

**上游工具与中间转换**

调用 `list_rules`，不传业务参数；解析并校验 `engine`、`version`、`count`、`categories`、`rules`。

**业务输出**

返回 `{type:"rules", data: RulesManifest}`。`categories` 是分类定义；`rules` 是逐条规则，包含 `id`、`category`、`severity`、`kind`、`match`、`desc`、`fix`。

**示例**

```text
lazynext-ai-slop-checker-53d1a015@rules=all
```

### 5. `rewrite`：安全改写结果

**业务输入**

`rewrite=text?text=<urlencoded-text>`，`text` 必填且非空。

**上游工具与中间转换**

调用 `rewrite_text`，参数为 `{text}`；校验返回的 `text`、`changed`、`changes`。

**业务输出**

返回 `{type:"rewrite", data:{text, changed, changes}}`。`text` 是改写后的文本，`changes` 是变更列表；没有安全改写时 `changed=false`、`changes` 为空数组。

**示例**

```text
lazynext-ai-slop-checker-53d1a015@rewrite=text?text=We%20should%20utilize%20this%20tool.
```

## 上游绑定与部署

`gateway.yaml` 为每个实际使用的原生 MCP 工具单独绑定了一个私有来源，全部标记 `adapter_only: true`，并放在扩展 `lazynext-ai-slop-checker-53d1a015` 的 `mcp_sources` 中：

| 绑定名 | 上游工具 | 使用对象 |
| --- | --- | --- |
| `slop_list_rules` | `list_rules` | `rules` |
| `slop_scan_text` | `scan_text` | `api` 文本模式 |
| `slop_scan_html` | `scan_html` | `api` HTML 模式 |
| `slop_scan_project` | `scan_project` | `project` |
| `slop_judge` | `judge` | `judge` |
| `slop_rewrite_text` | `rewrite_text` | `rewrite` |

**部署步骤**

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入同一扩展包目录。
2. 合并 `gateway.yaml` 的 `search.sources` 与 `extensions` 配置到网关；确保扩展键名保持为 `lazynext-ai-slop-checker-53d1a015`。
3. 网关加载 `index.mjs` 的 `resolve` 导出，并通过 `ctx.mcp.call` 调用上述绑定名。

**凭据要求**

该上游公开服务无需访问令牌或 API key；`gateway.yaml` 不配置 Authorization 头。README 和配置中都没有真实凭据。如果未来改为私有部署，应通过环境变量占位符注入，不要把密钥写入仓库；当前公开部署不需要任何 `env:` 配置。

**未使用或未暴露的能力**

- 未暴露 `scan_render`：它需要调用者提供复杂 snapshot 对象，或本地可选 Playwright 收集器；当前没有稳定的独立业务对象定位方式。
- 未暴露 URL 抓取：上游 MCP 的 `scan_text`/`scan_html` 只接收内容，不接收 URL；URL 收集依赖可选本地 Playwright，不是托管 MCP 的稳定能力。
- 未暴露本地目录扫描和本地目录 judge：远端 MCP 没有文件系统访问权限。
- 没有分页、关联 links 或列表翻页：上游对象都是按输入即时计算的报告或固定清单，没有上游对象 ID、集合页或可预取的关联对象。

## 错误与验证

- **`OBJECT_INVALID_REF`**：ref 格式不对、模式未知、查询参数未知/重复、缺少必填文本、布尔值或整数非法、`files` 不是合法数组等。
- **`OBJECT_AUTH_REQUIRED`**：仅在调用上游返回 401/403 或鉴权相关错误时映射；当前公开服务预期不会出现。
- **`UPSTREAM_ERROR`**：上游工具返回 `isError`、网络调用失败、响应不是 JSON、或关键报告字段缺失/类型不符。
- 上游没有对象 ID，因此不产生 `OBJECT_NOT_FOUND`；不存在的“对象”实际是非法 ref，按 `OBJECT_INVALID_REF` 返回。

## 未实测说明

本次交付依据仓库文档、OpenAPI、MCP 工具 Schema 和 `agent-surfaces.js` 的返回结构静态实现，**未在本次环境中联网调用线上 MCP 实测**。示例 ref 按上游公开 Schema 和工具输入限制构造，预期可直接返回对应类型的对象；如果上游版本升级改变了工具参数或响应字段，适配器会以 `UPSTREAM_ERROR` 报出格式不一致。
