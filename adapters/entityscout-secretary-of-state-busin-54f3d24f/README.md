# EntityScout 企业登记适配器

## 上游与地址

- 适配器 ID：`entityscout-secretary-of-state-busin-54f3d24f`
- 上游 MCP：`https://flintiva--secretary-of-state-business-search.apify.actor/mcp`
- 上游项目：`flintiva/entityscout-mcp`，Apify Actor：`flintiva/secretary-of-state-business-search`
- 传输：Streamable HTTP，只读调用。

## 凭据与部署

1. 在 Apify 创建 API Token。
2. 设置环境变量 `ENTITYSCOUT_AUTHORIZATION`，其值必须是完整请求头值：`Bearer <APIFY_TOKEN>`。不要把真实 Token 写入仓库。
3. 部署 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 到支持 ASG 0.6.2 的网关；确保网关可访问上述 HTTPS 地址。
4. 无需本地 npm 依赖，入口为单文件 ESM。

所有上游工具均需要 Apify 凭据。`search_business_entities` 和 `discover_new_business_filings` 按上游文档按返回实体计费；无匹配时可能不计费。本适配器未调用 `preview_entity_count`，也未调用任何写操作。

## 对象与搜索能力

- `company`：引用格式为 `company=<country|->:<jurisdiction|->:<url-encoded-name>`，例如 `company=-:-:Apple%20Inc.`。解析时调用 `search_business_entities`，按名称企业记录精确匹配，并可用引用中的国家、司法辖区限定结果。企业引用由实际返回记录生成；示例中的企业名称仅用于展示格式，未做在线核验。
- `filing`：仅提供 `filing=latest`，调用 `discover_new_business_filings` 获取默认最新一页（`maxResults: 20`），记录内嵌在 `data.items`。上游材料未提供逐条稳定标识，因此不生成单条申报引用，也不支持翻页或按地区、信号类型筛选。
- 搜索入口：`gateway.search:entityscout-secretary-of-state-busin-54f3d24f` 将查询词映射到 `search_business_entities.companyNames`，最多返回 25 条实际企业记录及企业引用，结果文本为单行摘要。该搜索同样需要凭据。

## 未实测与限制

- 交付时未持有可用 Apify Token，未实际上游调用，因此未验证在线计费、限流、字段名和真实响应结构。
- 响应解析兼容 MCP `structuredContent` 或文本 JSON，并从常见的结果数组键及企业字段别名中提取数据；实际字段若与常见命名不同，可能需要按真实响应调整字段映射。
- `form` 未建立独立对象：现有材料只说明动态申报中可能包含 SEC Form D，未提供可按表单 ID 查询的工具或稳定定位字段，因此避免伪造表单引用。SEC Form D 线索如出现在最新动态中，会随 `filing=latest` 返回。
- 未实现分页、按司法辖区或行业筛选动态申报、以及独立企业登记号正反向定位。
