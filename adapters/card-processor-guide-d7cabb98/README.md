# Card Processor Guide 适配器

## 上游与地址

- 上游：Card Processor Guide MCP `v0.2.0`，仓库 `brettev/cardprocessorguide-mcp`，由 Bermtek LLC 运营。
- 远端地址：`https://api.cardprocessorguide.com/mcp`（Streamable HTTP）。
- 产品与代理说明页：`https://cardprocessorguide.com/agents/`。
- 适配器 ID：`card-processor-guide-d7cabb98`。

## 部署

`gateway.yaml` 使用上游官方远端 HTTP 端点，直接绑定以下只读原生工具：

- `list_published_options` → 网关源 `cpg_list_options`
- `application_schema` → 网关源 `cpg_application_schema`

无需启动本地进程。若部署环境要求 stdio，也可改用仓库自带桥接包：

```yaml
transport: {type: stdio, command: npx, args: ['-y', 'cardprocessorguide-mcp@0.2.0']}
```

但当前交付的 `gateway.yaml` 使用上述 HTTP 方式。上游包要求 Node.js `>=18.0.0`。

## 凭据要求

- `list_published_options` 与 `application_schema` 是公开只读工具，README 明确说明无需 API Key、无需登录。
- `submit_match_profile` 是写操作且要求用户明确同意共享，本适配器未绑定、不会调用。
- `check_match_status` 需要提交后得到的 `profileId` 与 `statusToken`，无法提供无凭据即可冷启动的真实示例，因此未声明为对象。
- `explain_fit` 未在现有证据中给出可核验的完整输入枚举与输出 Schema，未猜测实现。

## 对象与检索

- `card-processor-guide-d7cabb98@collection=published`：公开处理器与合作伙伴费率卡目录，无凭据可读。目录项以 `offer=h-<哈希>` 引用，哈希由该条记录的 JSON 内容计算。
- `card-processor-guide-d7cabb98@offer=first`：返回公开目录第一条记录；也支持目录生成的具体 `h-<哈希>` 定位符。该定位符内容变化后会失效，需要重新读取目录或搜索。
- `card-processor-guide-d7cabb98@profile=schema`：`application_schema` 返回的公开匹配资料字段定义、枚举和敏感字段限制，并非已提交的商户资料。
- 提供 `gateway.search:card-processor-guide-d7cabb98` 搜索引擎。它读取完整公开目录，在适配器内按关键词做全文子串匹配并排序，不属于上游原生搜索接口；返回结果引用可再次通过 `offer=...` 解析。

## 未实测说明

- 未在真实网关上联网实测 `https://api.cardprocessorguide.com/mcp`，无法确认当前可用性、目录条数及实际响应字段。
- 现有证据只有工具名称和用途说明，没有工具级 JSON Schema。实现从 `structuredContent` 或文本内容中解析响应，并递归查找记录数组；若上游实际结构不符合此假设，会返回解析错误。
- 目录项文本由记录 JSON 压成单行生成，用于搜索匹配和展示，未假设具体标题字段。
- 目录定位符基于记录内容哈希；记录更新后旧哈希引用会返回未找到。
- 未提供凭据，未调用任何写工具。
