# zh0u9527-enscan-go-78093c28

ENScan_GO 企业信息适配器。只对外提供三类业务能力：按关键词搜索企业候选、按已知地址读取企业基本信息、按已知地址读取企业某一类关联信息的一页结果。

上游是本地运行的 `ENScan_GO` MCP 服务（`./enscan --mcp`），不是公开的 SaaS 接口。数据来自爱企查、天眼查、风鸟等需要 Cookie 的数据源，适配器本身不保存任何 Cookie。

## 业务对象与地址

### 1. 搜索能力

- 能力：企业候选搜索。
- 输入：查询词 `query`；召回数 `options.recallLimit`。
- 输出：`results`，每项包含 `ref` 和单行 `text`。
- 上游数据源：固定使用爱企查（`aqc`）。
- 单次最多返回 10 条，因为上游爱企查搜索接口固定每页 10 条。
- 候选 `ref` 形如：

```text
zh0u9527-enscan-go-78093c28@company=aqc:29453261288626
```

- 上游没有返回结果时，正常情况下应得到空候选列表。但上游 MCP 处理器在无结果时可能只返回“处理异常！”，此时适配器会按上游错误返回 `ok:false`，不会把错误伪装成空结果。

### 2. `company`：企业基本信息

- 地址：`zh0u9527-enscan-go-78093c28@company=<aqc|tyc|rb>:<pid>`。
- 业务输入：数据源 `aqc`、`tyc` 或 `rb`，以及对应数据源的企业 PID。
- 业务输出：统一字段的企业信息，包括 `name`、`legal_person`、`status`、`phone`、`email`、`registered_capital`、`incorporation_date`、`address`、`scope`、`reg_code`、`pid`，并补充 `source`。
- 读取方式：直接调用上游“根据PID获取企业基本信息”，不依赖之前的搜索、会话或工具列表。
- 返回的 `links`：指向该企业可读取的分类分页对象。关系名如下：
  - `aqc`：`icp`、`weibo`、`wechat`、`app`、`job`、`copyright`。
  - `rb`：`icp`、`app`、`wx_app`、`job`、`copyright`。
  - `tyc`：不生成分页链接，因为上游 MCP 的分页工具只允许 `aqc` 和 `rb`。
- 适配器不预取这些链接指向的数据。

### 3. `company_page`：企业分类信息分页

- 地址：`zh0u9527-enscan-go-78093c28@company_page=<aqc|rb>:<pid>:<category>:<page>`。
- 业务输入：数据源、企业 PID、分类、页码。
- 分类：`icp`、`weibo`、`wechat`、`app`、`job`、`wx_app`、`copyright`，但必须与数据源支持范围一致。
- 业务输出：`data` 包含 `source`、`pid`、`category`、`page`、`size`、`total`、`has_next`、`items`。`items` 是行内记录数组，不单独生成不可解析的行级引用。
- 翻页：`links.prev` 和 `links.next` 直接给出可再次 `resolve` 的完整地址。没有下一页时不生成 `next`。
- 上游爱企查和风鸟的分页实现没有可靠填充 `has_next`，适配器用 `page * size < total` 计算下一页；若上游明确返回 `has_next:true`，也会保留。

## 上游工具与中间转换

| 上游 MCP 工具 | 实际参数 | 适配器用途 | 必要转换 |
| --- | --- | --- | --- |
| `根据关键词详细信息` | `{type:"aqc", name:"<关键词>"}` | 搜索企业候选 | 上游该工具同时被注册为综合查询，适配器只接受数组形式的候选结果；非数组会报错，不会把综合查询选出的首条企业当作搜索候选。 |
| `根据PID获取企业基本信息` | `{type:"aqc|tyc|rb", name:"<pid>"}` | 读取 `company` | 上游参数名是 `name`，这里传入的是 PID，不是公司名；返回文本 JSON 后解析并校验 `name` 非空。 |
| `根据pid分页获取信息` | `{type:"aqc|rb", name:"<pid>", filed:"<分类>", page:"<页码>"}` | 读取 `company_page` | 上游参数名是 `name` 和拼写为 `filed` 的分类参数；`page` 按上游要求传字符串；返回 `{total,page,size,has_next,list}` 后统一成业务分页结构。 |

其他转换：

- 所有上游工具通过 `ctx.mcp.call` 只读调用。
- 上游工具把 JSON 放在 `content[].text` 中，适配器优先读取 `structuredContent`，否则解析文本 JSON。
- 上游错误文本包含 Cookie、登录、安全验证、401 等关键词时，对象读取抛出 `OBJECT_AUTH_REQUIRED`。
- 地址格式错误抛出 `OBJECT_INVALID_REF`；企业不存在或上游明确表示无结果时抛出 `OBJECT_NOT_FOUND`。
- 搜索运行时把异常转换为 `{ok:false, latencyMs, error:{kind:"api", message}}`。

## 未暴露的上游内容

- 不暴露 `get_ensd`。它返回的是内部字段映射和运行选项，且 `ENOptions` 中包含 Cookie 配置，不属于业务对象。
- 不暴露综合关键词查询工具。它会自行选取首个企业并抓取多类信息，不符合“搜索只返回候选、读取只返回指定对象或一页”的边界。
- 任务材料中出现的 `api`、`message` 没有可独立寻址的业务数据或读取接口，因此不声明为空壳对象。
- 不实现跨企业组合、筛选、统计、导出；这些由 Agent 在取得候选和对象数据后处理。

## 部署

上游没有固定的 npm 包，需部署 Go 二进制或 Release 产物：

```bash
go build -o enscan .
./enscan -v
# 编辑 enscan 同目录下的 config.yaml，填入所需 Cookie
./enscan --mcp
```

`ENScan_GO` 默认监听 `http://localhost:8080`。适配器的 `gateway.yaml` 使用：

```text
http://127.0.0.1:8080/sse
```

其中 `/sse` 是上游 `mcp-go` SSE 服务的默认入口路径；如果实际部署修改了监听地址、反向代理路径或 MCP 库版本，需要同步修改 `gateway.yaml` 中的三个 URL。

网关侧需要把三个私有工具实例全部绑定到本扩展的 `mcp_sources`。部署时确保网关进程能够访问上述本地或内网 MCP 地址。

## 凭据要求

适配器文件不包含任何实际凭据。凭据全部由上游 `config.yaml` 管理：

- 搜索：需要爱企查 Cookie，即 `cookies.aiqicha`。
- `company=aqc:...`：需要 `cookies.aiqicha`。
- `company=rb:...`：需要风鸟 Cookie，即 `cookies.risk_bird`。
- `company=tyc:...`：需要天眼查 Cookie，即 `cookies.tianyancha`。上游配置中的 `tycid`、`auth_token` 用于其他天眼查接口，是否必需取决于实际上游版本和调用路径。
- 企业分类分页：按地址中的数据源需要 `aqc` 或 `rb` 对应 Cookie。

爱企查和风鸟可能触发安全验证、登录校验、频率限制或 VIP 限制；Cookie 过期后需要重新获取。`./enscan -v` 会在二进制同目录生成 `config.yaml`，请勿把该文件或其中的 Cookie 提交到代码库。

## 未实测与已知限制

- 未连接真实 `ENScan_GO` MCP 服务，也未提供有效 Cookie，因此搜索、企业读取和分页读取均未做端到端实测。
- 示例 PID `29453261288626` 来自上游 README 的 API 示例，仅用于说明地址格式；没有验证该 PID 当前是否仍可查询。
- 上游 `runner/mcpServer.go` 两次注册了同名工具 `根据关键词详细信息`：第一次是候选搜索，第二次是综合查询。不同版本的 `mcp-go` 对同名工具的处理可能不同。若实际运行时该名称落到综合查询处理器，适配器搜索会明确报“未返回候选数组”，不会伪造候选。部署前应确认上游实际 `tools/list` 和调用行为，必要时在固定上游版本中消除同名冲突。
- `gateway.yaml` 按 SSE 默认路径 `/sse` 配置；若网关的 `type: http` 传输不支持 SSE，或上游使用其他路径，需要按实际环境调整。
- 上游数据源返回字段和错误文本可能随版本变化；当前字段映射依据任务节选中的 `runner/mcpServer.go`、`common/output.go` 和各数据源 `bean.go` 实现。
- 未暴露 `get_ensd` 是为了避免通过工具返回上游配置和 Cookie；如果上游变更该工具返回结构，不影响本适配器已声明的对象。
