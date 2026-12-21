# ChinaCarAPI 中国二手车列表适配器

本适配器把 ChinaCarAPI 的托管 MCP 服务映射为一个只读的 `listing` 业务对象，用于按车源 ID 冷启动读取中国二手车详情。

## 上游与地址

- 上游项目：`ThatMojo/encarapi-mcp`，注册名 `io.github.ThatMojo/chinacarapi-mcp`。
- 托管 MCP 地址：`https://mcp.chinacarapi.com/mcp`。
- 使用的上游工具：`get_chinese_car`，传入 `id`、可选的 `source` 和 `lang: "en"`。
- 数据来源：文档说明为中国二手车源，覆盖 Dongchedi 与 Che168。

对象地址格式：

```text
chinacarapi-chinese-used-cars-75b31bd0@listing=<url-encoded-id>[;source=<dongchedi|che168|che168_domestic>]
```

`source` 可省略；若同一个 ID 同时出现在多个平台，应从搜索结果中带上 `source`。适配器会直接调用 `get_chinese_car`，不依赖之前的搜索、工具列表或会话状态。清单中的数字 ID 只用于示意地址语法，并非已核实的在售车辆 ID。

适配器当前只暴露 `listing` 对象，没有声明自由文本搜索能力：上游虽然有 `search_chinese_cars`，但已知文档描述的是品牌、车型、年份、价格等结构化筛选参数，未提供可确认的自由文本查询契约。

## 部署与凭据

`gateway.yaml` 通过远程 HTTP MCP 连接 ChinaCarAPI，并为 `get_chinese_car` 绑定一个实例 `chinacar_chinese_car`。需要设置环境变量：

```text
CHINACARAPI_AUTHORIZATION=Bearer <ChinaCarAPI 密钥>
```

该值应包含完整的 `Bearer ` 前缀。密钥来自 ChinaCarAPI 或带中国数据权限的 EnCarAPI；不要把真实密钥写入仓库或配置文件。上游浏览器 OAuth 方式不适用于此网关配置，网关使用静态请求头。

未提供密钥、密钥无效或上游返回认证错误时，适配器返回 `OBJECT_AUTH_REQUIRED`；车辆不存在或已不可用时返回 `OBJECT_NOT_FOUND`；其他上游失败返回 `OBJECT_UPSTREAM_ERROR`。上游详情文本被截断或无法解析时返回 `OBJECT_UPSTREAM_ERROR` 或 `OBJECT_INVALID_DATA`。

## 未实测与限制

- 本适配器未进行线上实测：交付材料中没有可用密钥，也没有中国车源的实际 ID 或完整响应样本。
- 上游所有工具在文档中均要求 API 密钥，因此不存在可无凭据成功读取的公开示例。
- 实现兼容 MCP 的 `structuredContent`，以及上游以文本形式返回的 JSON；具体字段以 `get_chinese_car` 的真实响应为准，适配器只保证返回对象含有非空 `id`。
- 上游说明其文本输出在 40000 字符处截断；若单条车辆详情超过该长度，当前适配器可能无法解析完整 JSON 并报错。
- 仅执行只读调用，未绑定或调用任何写操作。
