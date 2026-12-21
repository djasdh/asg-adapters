# Hamro SAN 门店经营与低库存概览适配器

## 上游与地址

- 上游项目：`sansolutionnepal/hamrosan-mcp`（Hamro SAN: Restaurant & Retail）
- 上游版本：`1.0.0`；本适配器基于修订 `9e3168012103d82b84a83a344aa2989c6bac37a5` 的公开说明编写
- MCP 端点：`https://api.hamrosan.com/mcp`
- 传输方式：Streamable HTTP（`streamable-http`）
- 适配器 ID：`hamro-san-restaurant-retail-a2807706`
- 权限范围：上游声明为只读，本适配器仅调用读取工具，不调用任何写操作

可寻址对象：

| 对象 | 引用示例 | 上游工具 | 说明 |
| --- | --- | --- | --- |
| `stock` | `hamro-san-restaurant-retail-a2807706@stock=low` | `low_stock_items` | 当前门店低于最低库存阈值的商品报告，原始返回完整保存在 `data.report` |
| `store` | `hamro-san-restaurant-retail-a2807706@store=current` | `dashboard_summary` | 当前授权门店的经营概览，覆盖今日、昨日、本月至今销售、采购、收付款拆分、应收应付、客户数、热销商品和低库存数量 |

## 部署

1. 将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 放入 ASG 0.6.2 的扩展目录，扩展 ID 为 `hamro-san-restaurant-retail-a2807706`。
2. 网关加载两个远端 MCP 绑定：`hamro_san_low_stock_items` 与 `hamro_san_dashboard_summary`。两者都直连 `https://api.hamrosan.com/mcp`，不依赖本地 Node.js、npm 包或 stdio 进程。
3. 配置环境变量 `HAMROSAN_AUTHORIZATION`。网关会将该变量的值原样放入 `Authorization` 请求头，因此变量值应为完整的 `Bearer <access_token>`，而不是单独的令牌字符串。不要把真实值写入仓库、YAML 或本文档。

## 凭据要求

上游使用 OAuth 2.1（授权码 + PKCE，并支持动态客户端注册）。用户需先通过 Hamro SAN 的 OAuth 流程登录并选择要访问的门店，取得访问令牌。本适配器不实现交互式登录、浏览器跳转或动态客户端注册，只通过环境变量接收已取得的请求头值。

若账号管理多个门店，令牌对应的门店由上游登录时选择的门店决定；适配器没有切换门店的参数。令牌缺失、过期、未授权或未选择门店时，上游调用会失败，适配器返回 `OBJECT_UPSTREAM_ERROR`。

## 对象与解析说明

- `stock=low` 调用 `low_stock_items`，适配器不假定低库存结果一定是数组还是对象，而是将其放入 `data.report`，避免伪造商品 ID 或生成不可解析的逐行引用。
- `store=current` 调用 `dashboard_summary`，要求上游返回 JSON 对象；字段名称和层级完全以上游实际响应为准，适配器不改写其中的值。
- 优先读取 MCP 的 `structuredContent`；若不存在，则解析第一个文本内容块中的 JSON。若上游仅返回普通文本而非 JSON，适配器会抛出 `OBJECT_UPSTREAM_INVALID`，不会用空壳数据代替。
- 未知地址返回 `OBJECT_INVALID_REF`；上游工具错误返回 `OBJECT_UPSTREAM_ERROR`；请求已取消返回 `OBJECT_CANCELLED`。
- 实现内部只调用 `ctx.mcp.call`，没有直接 HTTP 请求、没有缓存、没有跨对象 ID 转换，也没有生成额外 `links`。

## 未实现的能力

`inventory` 类型没有单独暴露。证据只给出了 `search_items`、`top_selling_items` 等工具的名称和用途，没有给出查询词、日期范围、条码、分类等参数的字段名和类型，也没有给出商品行的稳定标识字段。为避免猜测上游接口或编造商品引用，本适配器不提供商品搜索、热销商品排行等需要这些参数的入口。`sales_summary`、`today_sales_summary`、`search_party`、`credit_parties` 和 `party_statement` 同样未绑定。

没有启用 `search` provide 或搜索路由，因为无法根据现有材料准确映射查询参数和结果字段。

## 未实测情况

- 编写时没有可用的 Hamro SAN 账号和访问令牌，未连接真实 `https://api.hamrosan.com/mcp` 执行任何调用。
- `dashboard_summary` 和 `low_stock_items` 的空参数调用行为、实际返回字段、分页方式以及错误文本格式均未实测；空参数调用仅依据公开说明未列出必填参数，不应视为已验证。
- 未验证上游在多门店账号、令牌过期、无权限和限流情况下的具体错误码；适配器目前统一归类为 `OBJECT_UPSTREAM_ERROR`。
- 未在真实 ASG 0.6.2 网关中验证 `env:` 请求头替换、超时和取消传播；`OBJECT_CANCELLED` 仅基于调用前后的取消信号检查。
