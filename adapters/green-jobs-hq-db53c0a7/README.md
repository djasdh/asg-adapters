# Green Jobs HQ 适配器（green-jobs-hq-db53c0a7）

面向 ASG 0.6.2 的只读适配器，连接 Green Jobs HQ 的远端 MCP 服务，提供气候、可再生能源与可持续发展职位的搜索、职位详情、公司档案和全球招聘概览。

## 上游与部署

- 上游项目：`freeman14/green-jobs-hq-mcp`，适配器标识为 `green-jobs-hq-db53c0a7`。
- 远端地址：`https://mcp.greenjobshq.com`，Streamable HTTP，无本地包和 `npx` 启动步骤。
- 凭据：按上游 README 说明为免费只读、无需 API Key 或登录；本适配器不包含任何实际凭据。若上游未来启用鉴权，需用 `env:` 占位配置，并可能返回 `OBJECT_AUTH_REQUIRED`。
- 部署：将 `asg-extension.json`、`index.mjs` 放入 ASG 扩展目录，并将 `gateway.yaml` 片段合并到网关配置后重载。运行环境需能访问上述远端地址。

## 对象与引用

- `green-jobs-hq-db53c0a7@overview`：调用 `green_jobs_overview`，读取全球气候招聘实时快照。这是无需 ID、无需凭据即可冷启动的固定示例；是否当前可达仍取决于上游服务和网络。
- `green-jobs-hq-db53c0a7@job=<令牌>`：由搜索动态生成，读取 `get_green_job`。令牌内封装了上游职位 ID、slug 或 URL，调用方不需要理解转换细节。也支持 `job=find:关键词`，先搜索再读取首条匹配职位。
- `green-jobs-hq-db53c0a7@company=<令牌>`：由搜索动态生成，读取 `get_green_company`。也支持 `company=find:关键词`，先搜索职位再读取其所属公司。
- 职位对象在能够确认雇主标识时会附带 `links.company` 业务关联；其余链接保留在原始数据中。`find:` 示例依赖上游当前确有匹配结果，结果为 `OBJECT_NOT_FOUND` 时不会伪造对象。

## 搜索

- 搜索入口标识：`gateway.search:green-jobs-hq-db53c0a7`。
- 实际调用 `search_green_jobs`，仅传关键词和数量上限，单次最多 20 条。
- 返回可解析的职位引用及单行摘要；不暴露上游分页游标，也不依赖历史搜索或会话。

## 未实测与限制

- 本次仅依据提供的静态材料实现，未实际联网调用上游，因此 `overview`、搜索和 `find:` 示例的可达性未实测。
- 上游 README 只给出了搜索的完整输入字段，`get_green_job` 与 `get_green_company` 的完整入参 Schema 未出现在节选中。实现按只读方式依次尝试同一标识的常见定位参数（如 `id`、`jobId`、`slug`、`company`、`url`）；上线前应结合真实上游 Schema 核实并收紧。
- 响应解析优先使用 `structuredContent` 或 JSON 文本；纯文本回退只识别 `greenjobshq.com` 的 `/job/`、`/jobs/` 链接，可能遗漏公司 slug 等元数据。
- 职位会过期或下架，已保存的职位引用之后可能返回 `OBJECT_NOT_FOUND`。
- 全部调用均为只读，不调用任何写操作。
