# EuroCompute Index 单源适配器

## 上游与身份

- 上游平台：EuroCompute Index，注册标识 `com.eurocomputeindex/eurocompute-index`，仓库 `computebench/eurocompute-index`。
- 上游 MCP 地址：`https://mcp.eurocomputeindex.com/mcp`，公开 streamable HTTP，零认证、只读。
- 本适配器 ID：`eurocompute-index-a23295cd`。平台身份与适配器身份分开，所有对象地址都使用本适配器 ID 作为命名空间。
- 本适配器只通过 `ctx.mcp.call` 调用上游四个公开工具，不直接访问 HTTP API，不调用写操作。

## 对象与地址

| 对象类型 | 地址格式 | 上游工具 | 说明 |
| --- | --- | --- | --- |
| `stock` | `eurocompute-index-a23295cd@stock=<provider-slug>` | `rank_eu_gpu_clouds` | 欧洲 GPU 云服务商评分与算力供给记录；例如 `stock=upcloud`。也支持 `stock=eu` 返回完整排名数据集。 |
| `carbon` | `eurocompute-index-a23295cd@carbon=<zone-code\|eu>` | `get_eu_grid_carbon_and_power` | `carbon=eu` 返回完整区域快照；搜索会按返回记录派生区域代码引用，单区域引用同样可冷启动解析。 |
| `api` | `eurocompute-index-a23295cd@api=eu` | `get_eu_inference_benchmarks` | 完整的主权 LLM 推理 API 基准与价格数据集对象。 |
| `model` | `eurocompute-index-a23295cd@model=eu` | `get_eu_2030_ai_forecasts` | 完整的欧盟 AI 基础设施 2030 预测模型输出数据集对象。 |

说明：`eu` 是本适配器表示“完整公开数据集快照”的稳定对象 ID，不是伪造的上游记录 ID。证据材料没有给出 `api` 与 `model` 数据中可稳定定位单行的标识，因此这两个类型只暴露数据集级对象；`stock` 与 `carbon` 可从上游返回记录派生 slug 或区域代码并独立解析。所有引用都不依赖之前的搜索、工具列表或会话。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml`、`README.md` 放入 ASG 扩展目录，目录名使用适配器 ID `eurocompute-index-a23295cd`。
2. 应用 `gateway.yaml` 中的 `search.sources` 和 `extensions.eurocompute-index-a23295cd.mcp_sources` 配置。
3. 四个上游工具均为远端 HTTP MCP，不需要 npm 包、本地进程或环境变量。
4. 运行时需要允许访问 `mcp.eurocomputeindex.com`；鉴权头、API Key、环境变量和额外依赖均不需要。

## 搜索

- 搜索入口 ID：`gateway.search:eurocompute-index-a23295cd`。
- 搜索由适配器从上表中四个公开工具读取数据后在本地做关键词匹配；查询词按空白拆分后要求全部命中。
- 服务商和碳区域结果返回可独立解析的 `stock=`、`carbon=` 引用；API 与预测数据集返回 `api=eu`、`model=eu` 引用。
- `options.recallLimit` 控制召回数量，最多 50 条；结果 `text` 为单行。任一上游调用或解析失败时返回 `{ok:false, latencyMs, error:{kind:"api", message:"..."}}`。

## 凭据与限制

- 上游声明为零认证公开 MCP，本适配器不配置任何凭据、不读取密钥环境变量、不发送 `Authorization` 头。
- 只读使用，不调用任何写工具。
- 当前实现以空对象参数调用上游公开读取工具。若上游后续变更工具参数要求、字段结构或开放范围，需要同步调整适配器。

## 未实测说明

本次生成环境未对真实上游执行调用，因此未完成端到端实测，也未验证四个工具在当前版本下的实时返回结构。实现依据仅限所给 README 中列出的工具名、公开地址、无认证说明和对象类型；空参数调用、`structuredContent` 或 JSON 文本返回、数组及字段提取均需在部署后以真实响应复核。`stock=upcloud` 与三个 `=eu` 示例为按上述契约设计的可解析地址；若上游要求额外参数或返回结构变化，解析或搜索会按实现返回错误。
