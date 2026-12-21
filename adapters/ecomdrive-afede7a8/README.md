# EcomDrive 只读适配器（ecomdrive-afede7a8）

## 上游与地址

- 上游：EcomDrive Merchant MCP Server，仓库 `tanjid/ecomdrive-ai-plugins`，版本 `1.0.2`。
- 统一远端地址：`https://app.ecomdrivebd.com/api/v2/mcp`。
- 传输方式：Streamable HTTP。
- 能力范围：仅使用上游文档声明的只读分析工具，不调用审批、取消、编辑或发货类操作。

## 可寻址对象

适配器按需绑定三个只读工具，已知引用可直接冷启动读取，不依赖先执行搜索或读取工具列表。

| 对象 | 引用格式 | 上游读取方式 |
| --- | --- | --- |
| 商家/店铺 `store` | `ecomdrive-afede7a8@store=<商家 ID>` | `get_workspace_context`，在已授权商家中按 ID 匹配 |
| 订单 `order` | `ecomdrive-afede7a8@order=<订单 ID 或订单号>` | `query_orders`，按标识查询并做精确匹配 |
| 库存商品 `inventory` | `ecomdrive-afede7a8@inventory=<商品 ID 或 SKU>` | `query_products`，按标识查询并做精确匹配 |

只返回上游真实记录；查无匹配时返回 `OBJECT_NOT_FOUND`，地址格式错误时返回 `OBJECT_INVALID_REF`。本适配器未声明全文搜索能力。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 放入 ASG 扩展目录。
2. 合并 `gateway.yaml` 中的 `search.sources` 和 `extensions.ecomdrive-afede7a8.mcp_sources`。
3. 为网关进程设置环境变量 `ECOMDRIVE_MCP_TOKEN`。
4. 重启或重新加载网关后，用 `ecomdrive-afede7a8@store=...` 等地址验证读取。

`gateway.yaml` 中每个原生工具单独绑定一个 `mcp_sources` 实例，均指向同一个远端 MCP 地址。

## 凭据要求

- 上游支持 OAuth 2.1 或个人 MCP 令牌（`aol_…`）。本网关配置只使用静态 `Authorization` 请求头，因此需要个人令牌；OAuth 登录流程未在本适配器中实现。
- 个人令牌可从 EcomDrive 的 **All Orders List → MCP** 面板获取。不同商户所在服务器可能提供各自的 `/api/v2/mcp` 地址；本适配器使用统一地址 `https://app.ecomdrivebd.com/api/v2/mcp`。
- `gateway.yaml` 仅保存 `env:ECOMDRIVE_MCP_TOKEN` 占位符。该环境变量的值会原样作为 `Authorization` 请求头发送，因此应设置为包含 `Bearer ` 前缀的完整值，例如 `Bearer aol_…`。不要把真实令牌写入仓库或配置文件。
- 上游按调用者自身的 EcomDrive 权限返回数据；财务字段、手机号和地址的可见性由上游控制。

## 未实测情况

- 编写时没有可用的 EcomDrive 商户账号或个人令牌，因此未对真实上游执行端到端实测，也未验证具体商户的权限范围。
- 所提供的材料只列出工具名称和用途，没有给出 `get_workspace_context`、`query_orders`、`query_products` 的完整入参及返回 Schema。当前实现依据文档中的“工作区上下文”“筛选订单列表”“按名称或 SKU 搜索商品列表”进行调用，并对常见响应包裹字段和对象标识字段做了兼容匹配。
- 若实际部署时上游的筛选参数名、分页要求或返回字段与上述推断不同，需要根据真实工具 Schema 调整 `index.mjs` 中的查询参数和字段列表。当前未使用分页遍历，单次查询无匹配时直接返回未找到。
- 未验证 OAuth 2.1 在静态网关头配置下的可用性；本部署路径明确依赖个人令牌。
