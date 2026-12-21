# GreenHired 只读适配器（`greenhired-d9f74461`）

## 上游

- 服务：GreenHired 官方远程 MCP 服务 `com.greenhired/mcp`（标题 GreenHired，版本 `1.0.1`），面向绿色/气候/能源/可持续发展/自然类职位。
- 地址：`https://mcp.greenhired.com/mcp`
- 传输：Streamable HTTP（无状态，MCP `2025-03-26`）。
- 仓库与文档：`https://github.com/greenhired/mcp`、`https://greenhired.com/mcp/`、`https://greenhired.com/developers/mcp/`。
- 证据版本：仓库 revision `008c24a07778a21832da0bb61c8d4fbf7e7c2686`。本适配器只依据所给 README 节选与注册表信息编写，未获得上游工具的完整输入/输出 Schema。

## 对象与能力

所有对象都只读，只通过 `ctx.mcp.call` 访问网关中绑定的只读原生工具，不调用 `update_my_profile`、`save_job`、`unsave_job` 等写操作。

| 对象类型 | 引用示例 | 上游工具 | 数据说明 | 登录/权限条件 |
|---|---|---|---|---|
| `job` | `greenhired-d9f74461@job=senior-sustainability-manager` | `get_job` | 单个职位，按 slug 读取完整详情 | OAuth 登录或 `ghk_` API key（`jobs:read`） |
| `jobs` | `greenhired-d9f74461@jobs` | `search_jobs` | 在招职位集合，默认最新优先，游标分页，`items` 为 `job` 引用记录，`links.next` 指向下一页 | OAuth 登录或 `ghk_` API key（`jobs:read`） |
| `job-categories` | `greenhired-d9f74461@job-categories` | `list_categories` | 28 个绿色职位分类及在招数量 | OAuth 登录或 `ghk_` API key（`categories:read`） |
| `my-account` | `greenhired-d9f74461@my-account` | `get_my_account` | 当前账户身份、所属公司与已授予权限 | 仅 GreenHired OAuth 登录 |
| `my-profile` | `greenhired-d9f74461@my-profile` | `get_my_profile` | 当前求职者资料 | 仅 OAuth，且授予 `profile:read` |
| `my-applications` | `greenhired-d9f74461@my-applications` | `list_my_applications` | 当前用户的申请及状态 | 仅 OAuth，且授予 `applications:read` |
| `my-saved-jobs` | `greenhired-d9f74461@my-saved-jobs` | `list_my_saved_jobs` | 当前用户保存的职位 | 仅 OAuth，且授予 `saved:read` |
| `my-company` | `greenhired-d9f74461@my-company` | `get_my_company` | 当前雇主用户的公司资料与角色 | 仅 OAuth，且授予 `company:read` |
| `company-jobs` | `greenhired-d9f74461@company-jobs` | `list_company_jobs` | 当前雇主公司的职位列表（不含申请人） | 仅 OAuth，且授予 `jobs:read` |

`job` 的示例 slug 仅用于演示引用格式，未核实为真实在招职位；实际请使用 `jobs` 集合或搜索返回的引用。`jobs` 的游标地址形如 `greenhired-d9f74461@jobs?cursor=<urlencoded cursor>`，由 `links.next` 自动给出。

## 凭据与登录条件

- 上游文档明确说明：3 个职位搜索工具（`search_jobs`、`get_job`、`list_categories`）需要 GreenHired OAuth 登录，或使用向 `partners@greenhired.com` 申请的 `ghk_` API key（`search_jobs`/`get_job` 需要 `jobs:read`，`list_categories` 需要 `categories:read`）。
- 6 个账户/雇主只读工具（`get_my_account`、`get_my_profile`、`list_my_applications`、`list_my_saved_jobs`、`get_my_company`、`list_company_jobs`）只能通过 GreenHired OAuth 2.1（PKCE）登录授权，API key 不适用。
- 未发现无需凭据即可读取的公开工具，因此没有“无凭据可成功读取”的实测示例；未持有任何实际凭据。
- `gateway.yaml` 统一使用环境变量占位 `GREENHIRED_AUTHORIZATION`，值为完整的 `Authorization` 请求头内容（例如 `Bearer <token>`，具体认证方案以 GreenHired 开发者文档为准）。文档节选未给出 API key/OAuth 令牌的具体请求头写法，部署时须按官方文档填写，不要把凭据写入本文件。
- 账户类工具依赖 OAuth 授权会话；若部署环境只能提供静态请求头，可能无法完成交互式 OAuth 流程或令牌会过期，此时这些对象会返回 `OBJECT_AUTH_REQUIRED`。这是上游授权条件限制，不是适配器可自行解决的凭据问题。

## 部署

- 入口：`index.mjs`，无额外依赖，仅使用 `ctx.mcp.call` 访问已绑定工具。
- `gateway.yaml` 为 9 个只读原生工具各绑定一个独立实例，全部设置 `adapter_only: true`，全部列入扩展 `greenhired-d9f74461` 的 `mcp_sources`，超时 30 秒。
- 适配器通过 `resolve` 对象地址；搜索能力由 `engine` 提供，清单声明 `provides: ["search"]` 与引擎 `gateway.search:greenhired-d9f74461`。

## 搜索

- 能力：`general`，必须提供查询词，示例 `remote renewable energy`、`sustainability manager`。
- 行为：调用 `search_jobs` 获取在招职位（按最新发布顺序，最多翻 3 页，结果上限 30），对每条职位按上游返回的 JSON 文本做小写全词匹配，返回形如 `{ref, text}` 的 `job` 引用；`text` 为单行标题、公司、地点、分类摘要。
- 未向 `search_jobs` 传入猜测的关键词参数：所给节选只列出了分类、国家、工作模式、雇佣类型、资历、公司、发布日期、薪资等筛选维度，未给出关键词参数名。因此这里只使用 `{}` 与已出现的游标参数，匹配在适配器内完成。没有认证时搜索返回 `ok:false` 和上游错误信息。
- 由于只在最新的有限页内做本地匹配，查询词应尽量与职位标题、公司或分类字段一致（上游职位为英文为主）；不保证覆盖全部历史职位。

## 解析、分页与未实测说明

- 上游响应优先读取 `structuredContent`；否则尝试把 `content` 文本解析为 JSON；若为纯文本则包装为 `{text}`。数组响应包装为 `{items:[...]}`，对象原样返回。
- `get_job` 入参按文档“按 slug 读取”使用 `{slug}`。`search_jobs` 游标入参使用 `cursor`，并兼容输出中的 `next_cursor`、`nextCursor`、`cursor`（含 `pagination`/`meta` 嵌套）；这些字段名来自 README 的“cursor paging”描述，未见完整 Schema，属于防御性兼容。
- 职位列表从 `jobs`、`items`、`results`、`data` 及其嵌套对象中查找数组；构建 `job` 引用要求每条记录含 `slug`（兼容 `job_slug`、`jobSlug`、`url_slug`），缺失时返回上游格式错误，不会伪造引用。
- 上游工具错误按文本映射：未找到/404 → `OBJECT_NOT_FOUND`；未认证/无权限/401/403/scope 等 → `OBJECT_AUTH_REQUIRED`；其余 → `UPSTREAM_ERROR`。无效引用或无效游标 → `OBJECT_INVALID_REF`。
- 本适配器未在真实 GreenHired 服务上实测：没有可用凭据，也没有工具输入/输出 Schema，字段名、游标格式、错误文本与示例 slug 均需在有凭据环境中验证后再投入生产。
