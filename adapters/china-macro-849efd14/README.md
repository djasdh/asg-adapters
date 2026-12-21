# China Macro 单源适配器

## 上游

- 上游包：`@pipeworx/mcp-china-macro@0.2.1`
- 上游 MCP 端点：`https://gateway.pipeworx.io/china-macro/mcp`
- 上游仓库：`https://github.com/pipeworx-io/mcp-china-macro`
- 适配器 ID：`china-macro-849efd14`
- 本适配器只读，只通过 `ctx.mcp.call` 调用上游工具，不调用任何写操作。

## 对象与地址

对象地址统一以 `china-macro-849efd14@` 开头。

| 对象类型 | 地址格式 | 上游工具 | 示例 |
| --- | --- | --- | --- |
| `lpr` | `china-macro-849efd14@lpr=latest` | `china_lpr_latest` | 最新一期贷款市场报价利率 |
| `lpr` | `china-macro-849efd14@lpr=history&months=6` | `china_lpr` | 最近 6 个月 LPR，`months` 取 1 至 12 |
| `indicator` | `china-macro-849efd14@indicator=cpi` | `china_macro_indicator` | 默认宏观指标查询 |
| `indicator` | `china-macro-849efd14@indicator=gdp&periods=4&source=nbs` | `china_macro_indicator` | NBS 直连口径，`periods` 取 1 至 36 |
| `indicator` | `china-macro-849efd14@indicator=cpi&source=nbs&region=all` | `china_macro_indicator` | NBS 直连省级截面；`region` 需与 `source=nbs` 同时使用 |
| `house-price` | `china-macro-849efd14@house-price=latest` | `china_house_prices` | 最新月份 70 城截面 |
| `house-price` | `china-macro-849efd14@house-price=city:Beijing` | `china_house_prices` | 指定英文城市名的历史数据 |
| `house-price` | `china-macro-849efd14@house-price=month:2024-12` | `china_house_prices` | 指定 `YYYY-MM` 月份截面 |
| `rate` | `china-macro-849efd14@rate=shibor&days=30` | `china_rates` | SHIBOR，可选 `days` |
| `rate` | `china-macro-849efd14@rate=yield_curve&periods=20` | `china_rates` | 国债收益率曲线，`periods` 取 1 至 60 |

`indicator` 支持的上游指标键为 `cpi`、`ppi`、`pmi`、`gdp`、`industrial_production`、`retail_sales`、`fixed_asset_investment`、`money_supply`、`trade`。返回数据保留上游原始响应结构，不重命名或换算字段单位。

上游说明中列出的 `news` 业务域没有可查证的新闻工具或响应结构，因此本适配器不声明 `news` 对象，也不提供搜索能力。

## 部署

`gateway.yaml` 使用上游公开 Streamable HTTP 端点，为每个原生工具建立独立 MCP 源，并通过 `adapter_only: true` 仅暴露给适配器使用。

如改为本地 stdio 启动，可参考以下方式，但本适配器默认配置不采用：

```yaml
transport:
  type: stdio
  command: npx
  args: ["-y", "@pipeworx/mcp-china-macro@0.2.1"]
```

`gateway.yaml` 中包含 5 个原生工具绑定：`china_lpr`、`china_lpr_latest`、`china_macro_indicator`、`china_house_prices`、`china_rates`。

## 凭据要求

HTTP 端点按上游文档为无凭据访问，无需 Cookie、会话或 API Key，因此 `gateway.yaml` 未配置请求头。

上游 npm 包支持可选环境变量 `PIPEWORX_API_KEY`：不设置时使用匿名调用并受每日额度限制，设置后可提高额度。本仓库不包含任何实际凭据；如需启用，仅通过部署环境注入。

## 未实测与限制

- 本次交付未连接真实上游进行端到端实测；对象地址、参数校验和响应解析依据所给 README 与包元数据实现。
- 上游 LPR 仅提供滚动约 12 个月窗口，`months` 上限为 12。
- NBS 直连、省级 `region`、SHIBOR `days` 和收益率曲线 `periods` 的细粒度枚举或额度限制以真实上游为准；当前适配器只做已明确的参数校验，并把上游错误透传为读取失败。
- 响应解析优先使用 MCP `structuredContent`，缺失时解析首个文本内容块；若上游返回空对象、空数组或非 JSON 文本，将按读取失败处理。
- 地址中的城市名、地区名等按 URL 编码规则解析；示例仅展示格式，实际数据可用性取决于上游当前发布情况。
