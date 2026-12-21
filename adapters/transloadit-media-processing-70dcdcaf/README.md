# transloadit-media-processing-70dcdcaf

Transloadit 媒体处理 MCP 的只读 ASG 单源适配器。对外只提供文档检索、文档读取、Robot 目录、Robot 参数、Template 目录和 Workspace 资料，不暴露创建 Assembly、等待 Assembly 或执行处理等写操作。

## 业务能力

| 业务对象或能力 | 地址示例 | 是否需要账号 | 上游工具 |
| --- | --- | --- | --- |
| 文档搜索 | 搜索查询，返回 `doc` 引用 | 否 | `transloadit_search_docs` |
| 文档对象 `doc` | `transloadit-media-processing-70dcdcaf@doc=/docs/sdks/mcp-server` | 否 | `transloadit_get_doc` |
| Robot 对象 `robot` | `transloadit-media-processing-70dcdcaf@robot=/image/resize` | 否 | `transloadit_get_robot_help` |
| Robot 目录 `robot_catalog` | `transloadit-media-processing-70dcdcaf@robot_catalog=limit=20` | 否 | `transloadit_list_robots` |
| Template 目录 `template_catalog` | `transloadit-media-processing-70dcdcaf@template_catalog=page=1` | 是 | `transloadit_list_templates` |
| Workspace 资料 `profile` | `transloadit-media-processing-70dcdcaf@profile=me` | 是 | `transloadit_get_profile` |

## 输入与输出

### 搜索

搜索入口的 `engine.name` 为 `transloadit-media-processing-70dcdcaf`，`engine.id` 为 `gateway.search:transloadit-media-processing-70dcdcaf`。输入是查询词，长度按上游要求限制为 2 到 200 个字符；`options.recallLimit` 会被限制到 1 到 20，默认 8。输出为单行文本候选列表，每项包含：

- `ref`：可冷启动读取的 `doc` 对象地址。
- `text`：单行标题、文档分区和摘要。

搜索只调用上游文档搜索工具，不预取文档正文。上游错误会转换为 `{ok:false, latencyMs, error:{kind:'api', message}}`。

### 文档 `doc`

地址格式为 `doc=/docs/<path>`，可选查询参数 `start` 和 `max`。`start` 是非负整数偏移，默认 0；`max` 是每页 Unicode 字符数，默认 50000，范围 1000 到 50000，与上游限制一致。

适配器把地址中的路径和分页参数转换为 `transloadit_get_doc` 的 `url`、`start_index`、`max_chars`。返回 `data` 为上游的 `document` 对象，包含 `title`、`url`、`markdown`、`start_index`、`next_start_index`、`truncated`。当 `next_start_index` 不为空时，返回 `links.next`，指向下一页文档地址，不自动预取。

### Robot `robot`

地址格式为 `robot=/<category>/<name>`，适配器直接作为 `robot_name` 调用 `transloadit_get_robot_help`。返回 `data` 为上游单个 `robot` 对象，包含 `name`、`summary`、`required_params`、`optional_params`，以及上游提供时的 `examples`。

### Robot 目录 `robot_catalog`

地址格式为 `robot_catalog=` 后接查询串，支持 `category`、`search`、`limit`、`cursor`。默认 `limit` 为 20；适配器把这些参数转换为 `transloadit_list_robots` 的同名参数。

返回 `data.items`，每项是一条引用记录：`ref` 指向 `robot` 对象，`text` 是单行名称、标题和摘要。上游返回 `next_cursor` 时，适配器生成 `links.next`，其中保留原来的 `category`、`search`、`limit` 并带入 `cursor`，不预取下一页。

### Template 目录 `template_catalog`

上游没有按 Template ID 读取单个模板的只读工具，因此本适配器把 Template 列表建模为目录对象，而不是伪造单个 Template 地址。地址查询串支持：

- `page`：页码，默认 1。
- `page_size`：每页数量，默认 50。
- `sort`：`id`、`name`、`created`、`modified`。
- `order`：`asc`、`desc`。
- `keywords`：可重复出现，转换为上游 `keywords` 数组。
- `include_builtin`：`all`、`latest`、`exclusively-all`、`exclusively-latest`。
- `include_content`：`true` 或 `false`。

适配器把这些参数转换为 `transloadit_list_templates` 的 `page`、`page_size`、`sort`、`order`、`keywords`、`include_builtin`、`include_content`。返回 `data` 包含 `templates`、`page`、`page_size`、`total`。模板行内嵌在 `data.templates` 中。存在下一页或上一页时，通过 `links.next`、`links.prev` 提供地址，不预取。

### Workspace 资料 `profile`

仅支持地址 `profile=me`。适配器无参数调用 `transloadit_get_profile`，返回 `data` 中的 `id`、`name`、`nickname`。该能力需要账号凭据。

## 上游工具与中间转换汇总

- `transloadit_search_docs`：查询词和召回数量转换为上游参数；上游结果中的文档 URL 提取为 `/docs` 路径，并生成 `doc` 引用。
- `transloadit_get_doc`：解析 `doc` 地址中的路径和分页参数；上游错误码 `mcp_doc_not_found` 转为 `OBJECT_NOT_FOUND`。
- `transloadit_get_robot_help`：解析 Robot 名称并读取单个 Robot；缺少目标时转为 `OBJECT_NOT_FOUND`。
- `transloadit_list_robots`：解析目录查询串，生成 Robot 引用和下一页地址。
- `transloadit_list_templates`：解析 Template 目录查询串，生成模板目录数据和翻页地址。
- `transloadit_get_profile`：无参数读取当前 Workspace，整理为 `profile` 对象。

认证类上游错误码 `mcp_missing_auth`、`mcp_auth_rejected`、`mcp_insufficient_scope`、`mcp_credentials_rejected` 会映射为 `OBJECT_AUTH_REQUIRED`。无效地址抛出 `OBJECT_INVALID_REF`。

## 未暴露的能力

上游的 `transloadit_create_assembly` 会创建任务并可能产生费用或覆盖导出目标，不是只读能力，未暴露。`transloadit_get_assembly_status` 和 `transloadit_wait_for_assembly` 需要已知 Assembly ID 或 Assembly URL；材料中没有可验证的真实 Assembly 示例，为避免伪造 ID 或空壳对象，本适配器未声明 Assembly 对象。`transloadit_lint_assembly_instructions` 是校验动作而非业务对象，也未声明为对象。

## 部署

网关需要能通过 `npx` 启动 `@transloadit/mcp-server@0.10.3`，命令为 `stdio`。`gateway.yaml` 中每个原生工具都绑定为独立的 `adapter_only` 源，且全部列入 `extensions.transloadit-media-processing-70dcdcaf.mcp_sources`。

公开能力 `transloadit_search_docs`、`transloadit_get_doc`、`transloadit_list_robots`、`transloadit_get_robot_help` 不配置凭据环境变量，按上游说明在无账号模式下可读取公开文档和 Robot 目录。

账号能力 `transloadit_list_templates` 和 `transloadit_get_profile` 需要环境变量：

- `TRANSLOADIT_KEY`：Transloadit Auth Key。
- `TRANSLOADIT_SECRET`：Transloadit Auth Secret。
- 可选 `TRANSLOADIT_SIGNATURE_ALGORITHM`：`sha1`、`sha256` 或 `sha384`。如果 Auth Key 要求特定签名算法，需要在启动环境中设置；本适配器的 `gateway.yaml` 未强制写入该变量。

不要在仓库或 README 中写入真实凭据。网关部署时通过环境变量注入上述值。

## 实测情况

本交付未进行在线实测，也没有使用任何真实 Transloadit 凭据。公开文档、Robot 目录和 Robot 参数接口按仓库 README 与工具 Schema 实现，预期无需账号即可读取；Template 目录和 Workspace 资料需要有效的 `TRANSLOADIT_KEY` 与 `TRANSLOADIT_SECRET`，未验证具体账号下的返回数据。搜索入口的召回数量、分页链接和错误映射已按上游 Schema 实现，但未在真实 MCP 网关上执行端到端验证。
