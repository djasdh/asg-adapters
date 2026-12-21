# 万机阁 Wanjige 单源适配器

- 适配器 ID：`wanjige-ai-15b75a83`
- 上游：`chenwengui23/wanjige-mcp`（万机阁 Wanjige，中文 AI 工具市场）
- 服务地址：`https://qianjige.app.workbuddy.host/mcp?key={api_key}`
- 官网：`https://qianjige.app.workbuddy.host/`

## 暴露的对象

| 对象 | 地址示例 | 上游调用 |
| --- | --- | --- |
| 广州实时天气 | `wanjige-ai-15b75a83@weather=guangzhou` | `qj_call` → `qj_weather_now_cn_c195` |
| 月度工资个税 | `wanjige-ai-15b75a83@tax=20000` | `qj_call` → `qj_tax_calc`，参数 `monthly_salary` |

两个对象都只读取数据，不执行上游写操作。返回的 `data` 是 `qj_call` 的结果载荷；上游未公开其完整字段结构，因此适配器保留原始对象，不猜测字段含义。

## 部署

网关需要安装并启用本适配器。`gateway.yaml` 绑定的是万机阁官方的 stdio 桥接包 `wanjige-mcp@1.0.1`，由 `npx` 启动，需要 Node.js 18 或更高版本，并能访问 npm 仓库与万机阁服务。远端 Streamable HTTP 地址同样存在，但需要把密钥放在 URL 查询参数中；本适配器选择桥接包，避免在配置中拼接密钥 URL。

## 凭据与计费

- 推荐在网关运行环境中设置 `WANJIGE_API_KEY`，值为 `qj-sk-` 开头的万机阁 API Key；`gateway.yaml` 仅使用 `env:WANJIGE_API_KEY` 占位，不包含实际密钥。
- 据上游说明，未设置密钥时桥接包可进入免费试用，每天 3 次真实调用。若所用网关在环境变量缺失时拒绝启动，请先设置变量，或移除 `gateway.yaml` 中的 `env` 行后试用。
- `qj_call` 会按上游规则消耗积分；调用失败不扣积分。`qj_search_tools` 与 `qj_tool_detail` 免费，但本适配器未绑定它们。

## 未实测与已知限制

- 未对线上服务执行实测；以下结论来自所给仓库说明和注册表信息。
- 上游文档只展示了调用 `qj_weather_now_cn_c195` 回答“广州天气”，未给出参数示例。适配器据此按“城市专用工具、无参数”调用；若上游实际要求城市参数，该对象会返回上游错误，需要依据真实工具 Schema 修正。
- `qj_call` 的响应外壳和天气、个税结果字段没有公开 Schema。适配器仅解析 MCP 结果的标准外壳：优先取 `structuredContent`，否则尝试解析文本内容中的 JSON，再否则返回 `{ text }`。
- 未实现 `document`、`stock` 对象和搜索能力：证据未给出可核验的工具 ID、参数或搜索结果结构，无法保证可调用。文档、股票等能力可经万机阁目录发现，但不应在缺少 Schema 时猜测。
- 上游注册表服务版本为 `1.0.2`，npm 桥接包已发布的版本为 `1.0.1`；适配器固定使用 `wanjige-mcp@1.0.1`。
