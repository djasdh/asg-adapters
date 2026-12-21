# Source Foshan Furniture Tools 适配器

## 上游与地址

- 适配器 ID：`source-foshan-furniture-4f1113e9`
- 上游项目：`source-foshan/furniture-tools`，版本 `1.3.0`
- 上游 MCP 地址：`https://tools.sourcefoshan.com/mcp`
- 传输方式：Streamable HTTP
- 上游来源修订：`47499ba7f2a28383861cab30ea20b2a310e817d4`
- 上游提供四个只读工具：`find_furniture_hs_code`、`calculate_shipping_cbm`、`check_foshan_visit`、`check_china_visa_free`

本适配器只调用上述已绑定工具，不调用任何写操作。

## 部署方式

上游托管在 Cloudflare Workers，网关通过 HTTP 传输直接访问远端 MCP，无需本地安装 npm 包或启动子进程。`gateway.yaml` 为四个原生工具分别绑定了一个独立 MCP 源，并将来源列入本扩展的 `mcp_sources`。

`check_foshan_visit` 已按“每个原生工具单独绑定”的要求保留网关源，但当前没有对外暴露为 ASG 对象，原因见“未实测与边界”。

## 凭据要求

上游公开托管，不需要 API Key，也不要求注册；限制为每个 IP 每分钟 60 次请求。本适配器不需要任何环境变量或密钥，`gateway.yaml` 中也没有密钥占位符。实际凭据不应写入仓库或配置文件。

## 对象与地址

所有地址均以适配器 ID 开头，解析后直接通过 `ctx.mcp.call` 冷启动读取，不依赖之前的搜索、工具列表或会话。

| 对象类型 | 用途 | 地址示例 |
|---|---|---|
| `hs_lookup` | 按英文或中文产品描述、或六位编码查询家具 HS 候选编码及选择条件 | `source-foshan-furniture-4f1113e9@hs=query=wooden+dining+table` |
| `cbm_estimate` | 单个纸箱或若干供应商报价体积的 CBM、重量与集装箱建议 | `source-foshan-furniture-4f1113e9@cbm=length=120&width=60&height=50&quantity=10&weight=35` |
| `visa_entry_check` | 护照对应的中国免签、过境、签证或旅行证判断及路线条件 | `source-foshan-furniture-4f1113e9@visa=passport=US` |

`cbm_estimate` 也支持供应商体积形式，例如 `source-foshan-furniture-4f1113e9@cbm=volumes=12,8.5,3`。`hs_lookup` 可附加文档列出的可选参数 `category`、`material`、`limit`；`visa_entry_check` 可附加文档列出的可选参数 `days`、`purpose`、`arriving_from`、`leaving_to`、`arrival_date`。可选枚举值由上游工具校验，本适配器不臆造允许值。

对象数据为上游对应工具的 `structuredContent` 对象原样透传；如缺少结构化字段，会尝试解析文本内容中的 JSON 对象。地址格式错误或参数不是有效数字时返回 `OBJECT_INVALID_REF`；上游工具报错、限流、网络异常或返回格式不可识别时返回 `UPSTREAM_ERROR`。

未声明 `provides: ["search"]`，也未实现搜索入口：现有工具是单次编码查询、计算或入境判定，不能据此可靠生成多条独立对象的候选地址。

## 未实测与边界

- 本适配器未在真实网关中联网实测；实现依据是给定仓库说明、版本信息和公开接口描述，未调用写操作验证。
- 上游各工具的顶层 `structuredContent` 被原样返回，未假设或裁剪其内部字段。
- 当前未暴露 `check_foshan_visit` 对象：上游文档给出了工具名和参数名，但没有提供 `hands_on` 等参数在 MCP Schema 中是数组还是字符串，以及其他枚举和返回字段的精确 Schema；为避免猜测接口，仅保留网关绑定。
- 上游文档提到的国家列表、过滤值列表等独立 REST 端点不属于本适配器已知的 MCP 工具范围，因此未提供相应对象或搜索能力。
