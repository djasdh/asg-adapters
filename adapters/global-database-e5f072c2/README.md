# Global Database 适配器（global-database-e5f072c2）

本扩展把 Global Database 的托管 MCP 服务封装成少量只读业务能力：搜索公司候选、读取公司档案、读取一页公司候选集合，以及读取公司的官方注册记录、财务、所有权与数字足迹。所有上游访问都经过 `ctx.mcp.call`，没有写操作、缓存、预取或依赖会话状态。

平台身份是 `global-database-e5f072c2`，上游服务器身份是 `com.globaldatabase/mcp`，两者不混用。

## 对外能力

### 1. 搜索

- 引擎：`gateway.search:global-database`
- 名称：`global-database`
- 输入：`query`（必填）。看起来像域名或 URL 时按官网查询；否则按公司名称查询。
- 输出：`results[]`，每条为 `{ ref, text }`，`ref` 指向 `company` 对象，`text` 为单行公司名称及可得的国家、注册号摘要。
- 上游工具：
  - 域名查询：`get_company_by_website`，参数 `{ website: query }`。
  - 名称查询：`prospecting`，参数 `{ name: query, page: 1, per_page: limit }`。
- 召回上限：读取 `options.recallLimit`，限制在 1 到 25 条，默认 10 条。候选去重按公司标识进行。
- 不返回虚假候选；上游有候选但全部缺少公司标识时返回失败。

### 2. `company` 公司档案

- 地址：
  - `global-database-e5f072c2@company=id:<company_id>`
  - `global-database-e5f072c2@company=website:<domain>`
- 示例：`global-database-e5f072c2@company=website:tesco.com`
- 输入：已知公司 ID，或已知官网域名。
- 中间转换：
  - `id` 形式直接使用公司 ID。
  - `website` 形式先调用 `get_company_by_website({ website: domain })` 取得公司 ID；如果返回零个公司则报 `OBJECT_NOT_FOUND`，返回多个不同公司 ID 则报 `OBJECT_AMBIGUOUS`，不擅自取第一项。
  - 然后用 `get_company_details({ company_id })` 读取完整公司档案。
- 输出：`{ type: "company", data: <上游公司档案对象>, links }`。
- `links` 提供关联对象引用，不预取：`registry`、`financials`、`ownership`、`digital`。

### 3. `companies` 公司候选集合

- 地址：`global-database-e5f072c2@companies?<filters>&page=<page>&per_page=<per_page>`
- 示例：`global-database-e5f072c2@companies?name=Tesco&location_countries=GB&page=1&per_page=5`
- 上游工具：`prospecting`
- 支持的查询参数：
  - `name`：公司名称文本。
  - `location_countries`：逗号分隔的两位国家代码，例如 `GB,DE`。
  - `industry_keyword`：行业关键词文本。
  - `employees_gte`、`employees_lte`：非负整数。
  - `turnover_gte`、`turnover_lte`：非负数字。
  - `financial_turnover_currency`：三位货币代码。
  - `page`：默认 1，范围 1 到 100000。
  - `per_page`：默认 20，范围 1 到 50。
- 至少需要一个筛选条件；未知参数、重复参数或格式错误返回 `OBJECT_INVALID_REF`。
- 中间转换：查询串解析为 `prospecting` 参数；数组型国家参数以逗号连接；数值转为数字。筛选值原样传给上游，不猜测编码；调用方应提供上游接受的真实值。
- 输出：`{ type: "companies", data: { items, total, page, per_page, filters }, links }`。
  - `items[]` 是引用记录 `{ ref, text }`，每项指向 `company=id:<company_id>`。
  - `total` 为上游返回的总数；上游未提供时为 `null`。
  - `links.next`、`links.prev` 由同一组筛选条件和相邻页码生成，不预取下一页；是否生成下一页依据 `total`，无总数时依据本页行数是否达到 `per_page`。
- 上游行缺少公司标识时，不生成不可解析引用；若整页均有行但没有任何可引用公司，则返回 `OBJECT_DATA_INVALID`。

### 4. 关联对象 `registry`、`financials`、`ownership`、`digital`

四种对象都支持与 `company` 相同的定位形式：`id:<company_id>` 或 `website:<domain>`。

| 对象 | 示例 | 上游工具 | 输出 |
|---|---|---|---|
| `registry` | `global-database-e5f072c2@registry=website:tesco.com` | `kyb_company_details` | 官方注册记录原始对象，附 `links.company` |
| `financials` | `global-database-e5f072c2@financials=website:tesco.com` | `get_company_financials` | 财务数据原始对象，附 `links.company` |
| `ownership` | `global-database-e5f072c2@ownership=website:tesco.com` | `get_company_ownership` | 股东/所有权/集团结构原始对象，附 `links.company` |
| `digital` | `global-database-e5f072c2@digital=website:tesco.com` | `get_digital_insights` | 数字足迹原始对象，附 `links.company` |

`website` 定位同样先经 `get_company_by_website` 解析出唯一公司 ID，再以 `{ company_id }` 调用对应上游工具。`id` 定位直接调用对应工具。上游返回空对象、空数组或空值时报 `OBJECT_NOT_FOUND`；数组结果包装为 `{ records: [...] }` 以保持对象类型。

## 未纳入的能力

为保持业务原子性，没有把 23 个上游工具逐个暴露。以下能力未实现：人员搜索与联系人补全、KYB 搜索、董事/股东列表、集团结构独立工具、UBO 任务、按 LinkedIn/注册号/VAT/邮箱的独立解析、代码表查询、账号校验等。需要这些数据时，应由后续扩展或上游其他对象单独提供，本适配器不伪造对应地址。

## 部署与网关绑定

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展目录，入口为 `index.mjs`。
2. `gateway.yaml` 的 `extensions` 键严格使用适配器 ID `global-database-e5f072c2`。
3. 所有私有上游工具均以 `adapter_only: true` 绑定在 `search.sources`，并且每个原生工具单独一个实例：
   - `gdb_get_company_by_website` → `get_company_by_website`
   - `gdb_get_company_details` → `get_company_details`
   - `gdb_prospecting` → `prospecting`
   - `gdb_kyb_company_details` → `kyb_company_details`
   - `gdb_get_company_financials` → `get_company_financials`
   - `gdb_get_company_ownership` → `get_company_ownership`
   - `gdb_get_digital_insights` → `get_digital_insights`
4. 远端传输固定为 Streamable HTTP：`https://mcp.globaldatabase.com/mcp`。

## 凭据要求

- 上游要求 Global Database 账号的 OAuth 2.1 授权（Authorization Code + PKCE，支持动态客户端注册）。未授权访问会得到 401。
- 网关只配置静态请求头占位，不含任何实际凭据：

  ```yaml
  Authorization: "env:GLOBAL_DATABASE_AUTHORIZATION"
  ```

- 部署时设置环境变量 `GLOBAL_DATABASE_AUTHORIZATION`，其值必须是完整的 HTTP Authorization 头，即 `Bearer <有效的 OAuth 访问令牌>`。不要把令牌写入 `gateway.yaml`、README 或代码。
- 令牌需由具备浏览器/OAuth 能力的客户端按上游元数据完成登录后取得；本扩展只消费令牌，不实现 OAuth 登录、动态注册或刷新。令牌过期后需要由部署方重新获取并更新环境变量。
- 免费账号可完成注册，但持续使用受 Global Database 套餐和权限限制；某些字段或额度取决于账号订阅。
- 环境变量未设置、令牌无效或过期时，对象读取会返回 `OBJECT_AUTH_REQUIRED`，搜索返回 `ok: false` 且错误信息包含授权原因。

## 错误语义

- `OBJECT_INVALID_REF`：地址格式、定位类型、集合参数或编码不合法。
- `OBJECT_NOT_FOUND`：上游没有返回指定对象或对应页的数据。
- `OBJECT_AMBIGUOUS`：官网定位返回多个不同公司，需要改用公司 ID。
- `OBJECT_AUTH_REQUIRED`：缺少有效 OAuth 授权或令牌失效。
- `OBJECT_DATA_INVALID`：上游返回的数据结构无法形成合法引用记录。
- `OBJECT_UPSTREAM_ERROR`：上游 MCP 工具报错、网络错误或返回非 JSON 内容。
- 搜索失败统一返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

## 未实测说明

- 本次实现没有可用的 Global Database OAuth 令牌，因此没有对真实 MCP 端点执行联机调用；以上工具名、参数名、返回语义依据题目提供仓库文档、README、技能说明与示例整理。
- 没有实际运行网关加载或远程 OAuth 联调；`gateway.yaml` 与 `index.mjs` 未经过真实 Global Database 响应验证。
- 由于材料未给出各工具的完整 JSON Schema，响应解析采用对常见包装键的兼容处理：直接对象、数组、`companies`/`results`/`items`/`rows`/`matches`/`candidates`/`records`/`data`/`result`/`company` 包装，以及 `total_companies`/`total` 等总数键。真实响应字段如果与这些假设不同，需要按联机结果调整；任何无法解析的响应都会显式报错，不会伪造数据。
- 示例中的 `tesco.com` 与公司名称查询来自上游公开文档，但未验证其在当前账号下是否返回数据；示例用于表达真实可用的地址格式。
- `prospecting` 的筛选值未在适配器内通过 `get_nomenclature` 预解析；调用方应传入上游实际接受的筛选值，否则上游可能返回空结果或错误。
