# ZipTax 销售税税率适配器

- 适配器 ID：`ziptax-sales-tax-25736835`
- 上游 MCP：ZipTax Sales Tax API
- 上游地址：`https://mcp.zip-tax.com/`
- 传输方式：Streamable HTTP，无状态，仅使用 `POST`
- 上游源码：<https://github.com/ZipTax/ziptax-mcp>（修订 `375a97625f2d5f0c1d9d660918ba8c116a062cb5`）
- 官方文档：<https://docs.zip.tax/guides/agents-and-llms/mcp-server>

## 提供的能力

### 对象 `location`

按完整街道地址或经纬度查询美国、加拿大及美国属地的销售与使用税税率，返回上游的辖区拆分结果。

可用地址形式：

- `ziptax-sales-tax-25736835@location=address:200%20Spectrum%20Center%20Dr%2C%20Irvine%2C%20CA`
- `ziptax-sales-tax-25736835@location=lat:40.7128,lng:-74.0060`

地址部分必须进行 URL 编码。解析时只把地址或坐标转换为上游 `lookup_tax_rate` 的参数，不依赖先前的搜索、工具列表或会话。每次调用都会计入上游 API 密钥的计费请求。

### 对象 `account`

查询当前 API 密钥对应账户的用量与配额：

- `ziptax-sales-tax-25736835@account=current`

该对象调用上游 `get_account_metrics`，需要有效 API 密钥。

### 搜索

提供 `gateway.search:ziptax-sales-tax-25736835` 搜索引擎，输入完整街道地址或“纬度,经度”，返回一条可直接解析的 `location` 引用。结果文本为上游返回内容的单行 JSON 表示，不假设未在材料中给出的字段名。

## 凭据要求

上游要求 API 密钥，推荐通过 `X-API-KEY` 请求头传递。`gateway.yaml` 中使用环境变量占位：

```text
ZIPTAX_API_KEY
```

部署前设置该环境变量即可，仓库和配置中不包含实际密钥。也可按上游文档改用 `Authorization: Bearer <key>`。缺少密钥时，适配器会把上游错误映射为 `OBJECT_AUTH_REQUIRED`。

密钥可从 <https://platform.zip.tax> 获取。加拿大税率、历史期间、产品税码等能力受账户套餐限制，由上游按其规则拒绝。

## 部署

1. 在网关环境中设置 `ZIPTAX_API_KEY`。
2. 加载本目录的 `asg-extension.json`、`index.mjs` 和 `gateway.yaml`。
3. `gateway.yaml` 将两个原生只读工具分别绑定为 `ziptax_lookup_tax_rate` 与 `ziptax_get_account_metrics`，均通过 HTTPS 直连上游，超时时间为 30 秒。
4. 无需安装 npm 包或本地进程。

## 限制与未实测说明

- 仅封装上游只读工具 `lookup_tax_rate` 和 `get_account_metrics`，不调用任何写操作。
- 未提供仅邮编的引用：材料中的工具输入约束要求 `address` 或 `lat` 与 `lng` 二选一，虽然文档提到邮编兼容用法，但适配器不依赖该未在 Schema 中保证的路径。
- 未暴露历史期间、税码、调整项、XML 格式等可选参数，统一使用上游默认 JSON 结果。
- 未使用真实 API 密钥对 `https://mcp.zip-tax.com/` 进行实测；对象与搜索行为依据所给 README、工具定义和网关配置编写。实际部署前应使用有效密钥验证上游响应格式与账户权限。
