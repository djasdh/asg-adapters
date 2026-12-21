# link-in-bio-creator-contact-enricher-81e217db

本适配器将上游 Apify MCP 中的 Link-in-Bio 创作者主页增强能力，映射为一个业务对象 `profile`。它不逐项照搬上游工具，也不提供搜索、批量任务、导出或分析能力。

## 业务输入

- 地址格式：`link-in-bio-creator-contact-enricher-81e217db@profile=<URL 编码的公开 bio 主页地址>`。
- 示例地址：
  - `link-in-bio-creator-contact-enricher-81e217db@profile=https%3A%2F%2Flinktr.ee%2Flinktree`
  - `link-in-bio-creator-contact-enricher-81e217db@profile=https%3A%2F%2Flinktr.ee%2Fgaryvee`
- 调用者只需给出已知的公开 bio 主页地址；适配器负责 URL 解码、协议校验，并用该地址冷启动读取上游，不需要先前搜索、工具列表或会话状态。
- 不提供分页、语言、分集等参数，因为上游该 Actor 以“传入主页地址并返回对应档案增强结果”为业务单位，材料中未出现目录列表或分页参数。

## 业务输出

- 成功时返回 `{ type: "profile", data }`，其中 `data` 是上游针对该主页返回的单个档案记录对象。
- 邮箱、社交账号、出站链接等属于该档案记录内嵌字段，不单独声明为 `contact`、`email` 等对象，避免在没有稳定独立标识时伪造可寻址对象。
- 对象不附带 `links`，因为材料中没有可验证的关联对象地址或分页游标；关联信息保留在档案记录本身，由 Agent 在后续 Python 中组合、筛选或分析。
- 错误使用标准 Error 并带 `code`：
  - `OBJECT_INVALID_REF`：地址格式错误或不是有效 http/https URL。
  - `OBJECT_AUTH_REQUIRED`：上游要求或拒绝了认证凭据。
  - `OBJECT_NOT_FOUND`：上游返回空结果或无法定位匹配档案。
  - `OBJECT_INVALID_RESPONSE`：上游返回内容不可解析或不具备档案对象形态。
  - `UPSTREAM_ERROR`：MCP 调用失败或上游返回失败状态。

## 上游工具与中间转换

- 上游 MCP 服务：`https://mcp.apify.com/?tools=red_homeland/link-in-bio-creator-enricher`。
- 原生工具：`red_homeland/link-in-bio-creator-enricher`，来自 Apify MCP 对指定 Actor 的暴露地址；`gateway.yaml` 中通过 `link_in_bio_enricher` 单独绑定。
- 适配器调用参数：`ctx.mcp.call("link_in_bio_enricher", { urls: [targetUrl] })`。材料中的 Actor 名称、`$0.006/profile` 计费单位与 README 的 `/enrich` 说明支持“按公开主页地址读取档案”的业务语义；具体字段名以上游实际 MCP schema 为准。
- 中间转换：
  1. 网关按首个 `@` 分发后，适配器解析 `profile=` 后的值，进行 URL 解码。
  2. 使用 `new URL(...)` 校验，只接受 `http:` 或 `https:`。
  3. 只调用一次上游原生工具，不预取、不遍历其他上游工具。
  4. 若 MCP 返回 `isError`，按错误文本归类为认证、未找到或上游错误。
  5. 读取结果时优先使用 `structuredContent`；若不存在，则解析 MCP 文本内容中的 JSON；若结构化内容自身仍包含 MCP `content` 文本块，也会尝试解析其中 JSON。
  6. 从数组包装 `profiles`、`items`、`results`、`records`、`output`、`data` 或单对象中定位档案。若返回多条记录，只接受与目标 URL 唯一匹配的记录；若只有一条记录则接受该唯一结果；无法确认时停止并报错，不擅自取第一条近似匹配。
  7. 若结果含错误字段或 `success: false`，按上游失败处理，不把错误包装成业务对象。

## 部署

- 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展包对应位置，由 ASG 网关加载。
- 扩展键名固定为 `link-in-bio-creator-contact-enricher-81e217db`，与 manifest 的 `id` 完全一致。
- `gateway.yaml` 的 MCP 源键名为 `link_in_bio_enricher`，并已列入 `extensions.link-in-bio-creator-contact-enricher-81e217db.mcp_sources`。
- 需允许运行时访问 `https://mcp.apify.com`，并为 Actor 执行预留足够超时；本适配器设置 `timeout_ms: 120000`。
- 不提供 `provides: ["search"]`，因为上游要求已知 bio 主页地址，并不提供关键词候选搜索接口。

## 凭据要求

- 该 Apify 远端 MCP 需要 Apify 凭据，材料中没有可无凭据直接读取的公开示例。
- 在运行环境中设置 `APIFY_AUTH`，其值应为完整的 `Authorization` 请求头值：`Bearer <APIFY_TOKEN>`。请勿把真实令牌写入 `gateway.yaml` 或本 README。
- 若未配置或凭据无效，适配器返回 `OBJECT_AUTH_REQUIRED`。
- 上游 Actor 可能产生 Apify 平台用量费用；本适配器本身不实现计费或配额。

## 未实测情况

- 编写时没有提供有效的 Apify 令牌，因此没有对真实远端 MCP 进行端到端读取测试。
- 原生工具名依据所给 Apify MCP URL 中的 `tools=red_homeland/link-in-bio-creator-enricher`；输入参数 `urls` 依据材料中的 Actor 业务语义与同套 Actor 的接口风格实现，所给材料未附该 Actor 的完整 MCP 输入 Schema。
- 响应解析兼容了 MCP `structuredContent`、文本 JSON、常见数组包装和单档案对象，但上游实际返回字段需在具备凭据后用真实请求确认；若官方 Schema 的输入键名或工具名不同，应按官方 Schema 校正 `gateway.yaml` 与 `index.mjs` 后再视为已验证。
