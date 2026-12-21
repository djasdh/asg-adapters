# FoodCalorie China 适配器

## 上游与地址

- 上游项目：`Jihaochang1/foodcalorie-mcp`（revision `9d83c9936a1149db6baadcfe03b5aa5d4bd43ca2`）
- 上游包：PyPI `foodcalorie-mcp`，版本 `0.1.5`
- 适配器 ID：`foodcalorie-china-bd9ff859`
- 对象地址：`foodcalorie-china-bd9ff859@food=<名称>[&brand=<品牌>]`
- 地址示例：`foodcalorie-china-bd9ff859@food=苹果`
- 搜索入口：`gateway.search:foodcalorie-china-bd9ff859`

`food` 对象表示上游返回的单个食品条目。`resolve` 会按地址中的名称调用 `search_food_by_name`，再以名称精确匹配；地址带品牌时同时按品牌过滤。名称或品牌中的空格、中文及特殊字符在生成的引用中会进行 URL 编码，也可直接使用中文名称。

## 已实现能力

- 只读调用上游 `search_food_by_name`，用于按中英文关键词搜索食品。
- 将搜索结果转换为可再次解析的 `food` 引用，供搜索入口返回。
- 返回的食品数据保留上游记录原貌，不补造上游未提供的营养字段。
- 未绑定条码查询。上游 README 明确说明免费数据中的条码是示例占位值，真实商品条码通常查不到，因此不把条码作为对象地址。
- 未实现写入操作，也未接入每日汇总、食品对比或健康提示等计算型工具。

免费版覆盖 103 条通用食品，热量、蛋白质、脂肪、碳水化合物均有数据。README 提到的 Pro 版 116 条连锁餐饮数据为付费数据包，本适配器不包含、不读取也不尝试获取该数据包。

## 凭据要求

免费查询无需 API Key 或 Access Token，`gateway.yaml` 中不需要配置任何密钥或环境变量。Pro 数据需要另行购买，本适配器没有配置 Pro 凭据，也不会读取未声明的 token。

## 部署方式

`gateway.yaml` 使用 `uvx` 通过 stdio 启动固定版本：

```text
uvx --from foodcalorie-mcp==0.1.5 foodcalorie-mcp
```

运行环境需要安装 `uv`，并满足上游要求的 Python 3.12 及以上版本。首次执行时 `uvx` 需要从 PyPI 下载包；上游说明其数据集随包分发，服务运行时不发起外部请求。离线环境需预先缓存该包。

## 未实测情况

本适配器未在真实网关或真实上游进程中联调。材料仅提供了工具名称和说明，没有提供上游工具的完整输入 Schema 与返回示例；当前实现依据“按名称关键词搜索”的文档约定使用 `query` 参数，并兼容常见的结果数组包装形式。若上游实际参数名或返回结构与材料描述不同，需要按真实 Schema 调整。
