# KinetiCAD CNC 零件适配器

## 上游与地址

- 上游：KinetiCAD CNC Parts，MCP Registry 名称 `ai.kineticad.get/cnc-parts`，版本 `1.0.1`。
- 远端 Streamable HTTP 地址：`https://get.kineticad.ai/mcp`。
- 仓库：`https://github.com/KinetiCAD/kineticad-mcp`，材料中的修订为 `1fc498dea570960906adaeadf97776300ff87256`。
- 公开说明称检查与报价无需账户或 API Key；本适配器不附带任何凭据。

## 对象与能力

- `file`：地址格式为 `kineticad-cnc-parts-ef4a990d@file=<part_id>`，对应上游 `view_part` 工具，读取指定零件的视图、尺寸和特征。
- 解析时会优先使用上游的 `structuredContent`；否则解析文本内容中的 JSON、普通文本和图片块。
- 上游工具返回错误时抛出 `OBJECT_UPSTREAM_ERROR`，地址不合法时抛出 `OBJECT_INVALID_REF`。
- 不提供搜索：材料中没有可查证的搜索工具或查询接口。
- 不提供 `order`：`request_order` 会提交订单请求，属于写操作，按只读要求不调用。
- 不提供 `price`：材料只给出 `price_part` 的用途，没有给出数量、材料、表面处理等输入参数及返回结构；在无法确认参数的情况下不猜测报价接口。

## 部署

将 `gateway.yaml` 合并到网关配置中，并把扩展目录放到网关可加载扩展的位置。网关为上游 `view_part` 创建单独实例 `kineticad_cnc_parts_view_part`，适配器通过该实例名调用；不需要设置环境变量或密钥。

## 使用条件

- 冷启动解析只依赖一个已知的 `part_id`，不依赖先调用 `build_part`、`price_part` 或其他会话状态。
- 获取 `part_id` 需要先由上游 `build_part` 构建零件，或按上游文档通过 HTTP 上传 STEP 文件；这些操作不在本只读适配器范围内。
- `file` 对象示例中的 `<part_id>` 只是格式占位符，不是真实 ID；材料未提供可直接使用的公开零件 ID。

## 未实测事项

- 未在本次交付中实际请求上游服务。
- 材料未包含 `view_part` 的完整输入、输出 Schema；本实现依据文档中“返回 `part_id`，可配合上述工具使用”的说明，假定输入参数名为 `part_id`，输出可能同时包含结构化内容、文本或图片。
- `part_id` 的实际字符集未在材料中说明；当前仅接受长度 1–128 的 URL 安全标识。若上游使用其他字符，需要按真实响应调整校验。
- 图片以 Base64 放在对象数据中，较大图片可能增加响应体积；未验证上游是否对图片大小有限制。
- 未验证上游的限流、超时、错误码及取消信号行为；调用未向 `ctx.mcp.call` 传递额外参数。
