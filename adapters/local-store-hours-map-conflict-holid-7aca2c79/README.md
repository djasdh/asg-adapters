# local-store-hours-map-conflict-holid-7aca2c79

本扩展把 UnitCostLab 的单个远端 MCP 工具 `check_local_hours_holiday` 适配成一个业务对象读取能力：按门店标识或门店名+城市或官网+品牌名，检查指定日期的营业时间、地图冲突、分班次、夏令时以及中国/英国/美国公共假日闭店情况。不把上游工具逐个复制为业务能力，也不提供候选搜索。

- 适配器身份：`local-store-hours-map-conflict-holid-7aca2c79`
- 上游平台：UnitCostLab（`com.unitcostlab.api/local-hours-holiday-check`）
- 上游 MCP 端点：`https://api.unitcostlab.com/mcp/local-hours-holiday-check`
- 上游工具：`check_local_hours_holiday`
- 计价依据：文档标注 `3 credits`（`$0.03/call`），错误请求按上游约定不扣费。

## 业务输入

对象类型为 `store_hours`，引用地址形如：

`local-store-hours-map-conflict-holid-7aca2c79@store_hours=store_name=Blue%20Bottle%20Coffee&city=San%20Francisco&target_date=2026-12-25&country=US`

`store_hours=` 后面是 URL 查询串，参数值需 URL 编码。支持的参数如下：

| 业务参数 | 是否必填 | 说明 |
| --- | --- | --- |
| `place_id` | 条件必填 | Google Maps 地点 ID；提供后可不提供门店名+城市。 |
| `store_name` | 条件必填 | 门店名称；需与 `city` 一起提供，或改用 `place_id`，或使用 `official_url`+`business_name`。 |
| `city` | 条件必填 | 门店所在城市，与 `store_name` 配对。 |
| `official_url` | 条件必填 | 门店或品牌官网 HTTPS 地址；需与 `business_name` 一起提供。 |
| `business_name` | 条件必填 | 品牌或商户名称，与 `official_url` 配对。 |
| `target_date` | 可选 | 目标日期，格式 `YYYY-MM-DD`；用于检查当日营业、分班次、夏令时及公共假日闭店。未传时由上游按默认日期处理。 |
| `country` | 可选 | 公共假日日历国家，仅支持 `US`、`UK`、`CN`。 |

三种定位方式至少提供一种：`place_id`；或 `store_name`+`city`；或 `official_url`+`business_name`。不支持其他参数，重复参数或空值会直接报错。

## 业务输出

`resolve` 返回：

```js
{ type: 'store_hours', data: { /* 上游返回的检查报告对象 */ } }
```

`data` 优先取 MCP 响应的 `structuredContent`；没有时解析第一个文本内容块中的 JSON；如果文本不是 JSON，则包装为 `{ text: "原始文本" }`。上游报告字段以实际部署响应为准，本扩展不额外拼装、不预取其他对象，也不生成 `links`。

读取失败时抛出带 `code` 的错误：

- `OBJECT_INVALID_REF`：地址格式错误、未知参数、参数为空、日期/国家/URL 格式不合法或缺少定位条件。
- `OBJECT_AUTH_REQUIRED`：上游返回未授权、缺少 API Key、402 付款要求或 403 拒绝。
- `OBJECT_NOT_FOUND`：上游返回 404、找不到地点或无法解析目标门店。
- `OBJECT_UPSTREAM_ERROR`：其他上游错误或返回内容无法解析。

## 上游工具与中间转换

1. 解析 `store_hours=` 后的查询串，只保留白名单业务参数，不接收任意上游参数对象。
2. 校验日期、国家、官网 URL 以及定位条件组合。
3. 将参数原样作为 `check_local_hours_holiday` 的工具参数，通过 `ctx.mcp.call` 只读调用上游；调用者无需先取得任何内部 ID。
4. 检查 `isError` 并按错误文本映射为上述错误码。
5. 从 `structuredContent` 或文本内容提取报告对象并返回 `store_hours`。

本扩展不提供 `provides: ["search"]` 和搜索运行时，因为上游节选仅证明存在单个付费检查工具，没有证明存在候选搜索或列表接口。

## 部署与凭据

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入网关扩展目录并按现有流程加载；`gateway.yaml` 已绑定远端 Streamable HTTP 端点及私有 `adapter_only` 源 `lsh_check_local_hours_holiday`。
2. 上游要求请求头 `Authorization: Bearer <预付 API Key>`。部署环境设置 `UNITCOSTLAB_API_KEY`，网关通过 `env:UNITCOSTLAB_API_KEY` 注入；不要将真实密钥写入 YAML、源码或本说明。
3. 密钥从 UnitCostLab 的预付套餐获取（文档给出的入口为 `https://api.unitcostlab.com/pricing`）。文档提到的 x402 按次付款方式未在本适配器中实现。
4. `gateway.yaml` 的 `extensions` 键与 manifest 的 `id` 完全一致，源名无重复且属于 `search.sources`。

## 未实测说明

- 本次交付未使用真实凭据调用上游，示例引用仅验证了地址解析格式，未验证真实门店查询结果。
- 任务节选给出了工具名、端点、用途及 `store_name`/`city`/`place_id`/`official_url`/`business_name`/`target_date` 等业务概念，但未包含 `check_local_hours_holiday` 的完整输入输出 Schema；参数名和字段映射需在首次联调时以实际 MCP/OpenAPI 响应核对。
- 所有调用均需有效预付密钥；没有可供无凭据直接成功读取的公开示例。
- 上游若对某些字段使用不同名称或强制要求额外字段，调用会按上游错误返回；应在部署前用测试密钥验证一条 `place_id` 引用和一条 `store_name`+`city` 引用。
