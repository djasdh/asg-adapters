# The Profound Agency 单源适配器

- 适配器 ID：`the-profound-agency-2d42cf7d`
- 上游：The Profound Agency MCP，仓库 `Jfromtheroc/the-profound-agency`，revision `afa5155f10bfc2bdd60b872dbe155b438977b6dd`
- 上游版本：`1.1.0`
- 上游地址：`https://theprofound.agency/api/mcp/`（Streamable HTTP，保留末尾斜杠）
- 文档地址：`https://theprofound.agency/mcp/`

## 凭据要求

按上游 README，该端点无需 API Key、账号或注册即可访问，`gateway.yaml` 中没有配置任何认证头或凭据。若上游以后改为需要认证，应由部署方通过 `env:变量名` 注入，不要将密钥写入仓库。

## 已实现能力

本适配器只绑定只读工具 `search_placements`，不调用任何写工具。

### 对象 `agency`

- 地址格式：`the-profound-agency-2d42cf7d@agency=<媒体名称、上游 ID 或 slug>`
- 示例：`the-profound-agency-2d42cf7d@agency=Mid-Day`
- `resolve` 会冷启动调用 `search_placements`（参数为空对象），在当前返回的媒体记录中按上游 ID、名称及其规范化文本匹配记录，并把原始记录作为 `data` 返回。
- 示例名称来自上游 README 的实际示例；是否存在于上游当前返回页取决于上游实时数据与分页。

### 搜索

- 搜索入口 ID：`gateway.search:the-profound-agency-2d42cf7d`
- 每次搜索都会实际调用 `search_placements({})`，然后在适配器内对返回记录的名称、ID、类别、地区、价格、描述等 JSON 字段做关键词匹配与简单排序。
- 结果文本会压缩为单行；结果引用均为可解析的 `agency=` 地址。
- 未向上游传递 `category`、`max_price` 等未在提供的节选中给出精确参数名的过滤条件，也未猜测分页参数。

## 网关部署

`gateway.yaml` 片段将 `profound_agency_search_placements` 绑定到远端 MCP 工具 `search_placements`，扩展键为 `the_profound_agency_2d42cf7d`，并只将该来源列入 `mcp_sources`。部署时合并到现有网关配置即可，不要覆盖同名的其他扩展。

## 未实现的对象

- `price`：上游 README 提到 `quote_placements` 返回含费用的报价，但提供的材料没有该工具的参数 Schema 和响应 Schema，因此没有猜测实现。
- `order`：`create_order` 是写操作，本适配器禁止调用；材料中没有给出只读订单状态工具的名称与 Schema，因此未声明订单对象。
- `plan_placements`、`quick_visibility_check` 等其他只读工具同样因缺少可核验的输入输出 Schema 未绑定。

## 未实测情况与限制

- 未对线上端点发起真实调用，未验证工具列表、`search_placements` 的完整输入 Schema、响应结构或分页方式。
- 解析逻辑兼容 `structuredContent`、`content[].text` 中的 JSON，以及顶层数组或常见包装键下的记录数组；若上游改为返回 Markdown 文本、完全不同结构的嵌套数据或非对象数组，可能无法解析。
- 记录标识优先取常见 ID/slug 字段，其次取名称字段；若上游字段名不在支持列表内，搜索仍可能返回结果，但引用可能无法生成，或 `resolve` 无法匹配。
- 冷启动和搜索只覆盖 `search_placements({})` 当前返回的记录；如果上游默认分页，未出现在该页的媒体不会被搜索或冷启动解析到。
- 搜索排序为本地简单评分，不等同于上游按价格、Domain Authority、Domain Rating 等过滤后的官方排序。
