# AI Pricing Guru 适配器

## 上游与地址

- 上游：AI Pricing Guru MCP，仓库 `aumedia/aipricing-mcp`，注册名 `guru.aipricing/mcp`。
- 远端地址：`https://www.aipricing.guru/mcp`，Streamable HTTP。
- 凭据：无需认证，公开可读。
- 本适配器只绑定并调用只读工具 `list_priced_models`；`estimate_model_cost` 与 `compare_model_costs` 未使用。

## 对象与地址

| 类型 | 地址示例 | 含义 |
| --- | --- | --- |
| `model` | `ai-pricing-guru-3151bb54@model=gpt-5.5` | 模型记录及当前价格 |
| `price` | `ai-pricing-guru-3151bb54@price=gpt-5.5` | 模型当前计价视图 |
| `catalog` | `ai-pricing-guru-3151bb54@catalog=models` | 全部已定价模型引用目录 |

模型 ID 在地址中需 URL 编码；实现会先精确匹配，再忽略大小写匹配。`model` 与 `price` 互相提供业务链接。`price` 优先提取上游记录中的 `pricing`、`prices`、`price`、`rates` 等计价字段；若记录采用扁平字段，则原样返回完整模型记录，避免丢失价格信息。

适配器先读取 `list_priced_models` 的完整结果，再在本地定位目标，因此已知模型 ID 可直接冷启动获取，不依赖搜索或会话。结果解析兼容 `structuredContent` 与 JSON 文本，并识别常见数组包装及模型标识字段。未找到模型返回 `OBJECT_NOT_FOUND`，地址格式错误返回 `OBJECT_INVALID_REF`，上游错误返回 `UPSTREAM_ERROR`，响应无法解析返回 `UPSTREAM_INVALID_RESPONSE`。

## 部署

将 `gateway.yaml` 中的 `search.sources.ai_pricing_guru_3151bb54_list_priced_models` 与 `extensions.ai-pricing-guru-3151bb54` 合并到网关配置，并将 `index.mjs` 放在扩展入口目录。上游为公开远端 HTTP 服务，不需要配置环境变量或密钥。

## 未实测说明

本适配器未在真实网关上联网实测。证据仅包含工具名称、功能说明和调用示例，未提供 `list_priced_models` 的完整输入输出 Schema；实现按常见字段做兼容解析。示例模型 ID 取自上游 README 的调用示例，未验证当前仍存在。若上游实际返回结构不在兼容范围内，会显式报错而不会返回空壳数据。上游文档提示价格可能因税费、区域或协商折扣而与账单不同，应以响应中的 `lastUpdated` 为准。
