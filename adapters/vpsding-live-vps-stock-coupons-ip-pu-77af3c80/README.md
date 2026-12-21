# VPSding 实时 VPS 库存与优惠码适配器

- 适配器 ID：`vpsding-live-vps-stock-coupons-ip-pu-77af3c80`
- 上游 MCP：`com.vpsding/vpsding-mcp`（VPSding — Live VPS Stock, Coupons & IP Purity MCP）
- 上游仓库：`0xkaka/vps-guide`，证据修订：`f9d12024aae718e0fbbc1484105fd1d28fa07128`
- 协议端点：`https://vpsding.com/mcp`，Streamable HTTP，只读

## 提供的对象

| 类型 | 地址示例 | 说明 |
| --- | --- | --- |
| `stock` | `vpsding-live-vps-stock-coupons-ip-pu-77af3c80@stock=all` | 读取 `search_vps_stock` 返回的实时 VPS 库存；`stock=<key>` 按商家、套餐或记录键定位 |
| `coupon` | `vpsding-live-vps-stock-coupons-ip-pu-77af3c80@coupon=all` | 读取 `get_vps_coupons` 返回的官方优惠码；`coupon=<key>` 按优惠码、记录键或商家定位 |

`all` 和带键地址都可以直接冷启动读取，不依赖先前的搜索、工具列表或会话。搜索生成的引用会把键进行 URL 编码，`resolve` 解码后在上游响应中匹配。未匹配到记录返回 `OBJECT_NOT_FOUND`，格式错误返回 `OBJECT_INVALID_REF`。

## 搜索

提供单一搜索入口 `gateway.search:vpsding-live-vps-stock-coupons-ip-pu-77af3c80`。搜索会读取上述两个只读工具，在适配器内按查询词匹配归一化记录及原始字段，返回可直接 `resolve` 的 `stock=<key>` 或 `coupon=<key>` 引用；单行文本由商家、套餐或优惠码、价格、线路、地区、库存状态等可得字段组成。

## 上游调用与数据转换

- 只通过 `ctx.mcp.call` 调用 `search_vps_stock` 与 `get_vps_coupons`，不调用任何写操作。
- 未获得这两个工具的参数 Schema，因此调用时传入空参数对象 `{}`，并在本地完成筛选；没有猜测或提交商家、线路、价格等过滤参数名。
- 响应优先读取 `structuredContent`；否则尝试解析文本内容中的 JSON（含代码块）；都不是 JSON 时保留为 `{text}`。
- 记录数组按常见字段名归一化，原始记录始终保存在每行的 `raw` 中。若无法识别数组结构，`<type>=all` 会返回原始响应；此时搜索没有可引用记录。
- `get_recent_restocks` 与 `check_ip_purity` 不属于本任务声明的 `stock`、`coupon` 对象，未暴露。

## 部署与凭据

- 使用任务给出的 `gateway.yaml` 片段：为两个原生工具分别绑定一个 `http` MCP 实例，并放入对应扩展的 `mcp_sources`。
- 上游公共文档称，该端点免 OAuth、免 API Key；因此配置中没有认证头。本 README 不包含任何实际凭据。
- 如果上游后续要求认证，应在上游绑定的 `transport.headers` 中使用 `env:变量名` 占位，不要把密钥写入仓库或配置文件。

## 未实测与限制

- 未对线上端点执行实际网络调用；以上能力来自所给 README 与清单证据。
- 两个工具的请求参数、分页方式和完整响应 Schema 未随材料提供。实现假设无参数 `{}` 可为上游接受；如果上游要求必填参数或使用非 JSON 文本格式，读取或搜索可能失败。
- 搜索与单键定位只覆盖一次上游调用实际返回的记录；未实现未知的分页参数，也不会伪造缺失的记录 ID。没有稳定键的行只会在 `=all` 结果中内联返回，不会生成不可解析的搜索引用。
- 仅做只读查询，不购买、不验证优惠码有效性、不修改任何上游状态。
