# amazon-ludodelot

本适配器将上游 MCP 服务 `ludodelot/amazon-product-research-mcp` 映射为 ASG 单源适配器。适配器 ID 为 `amazon-ludodelot`，所属平台为 Amazon；适配器身份与平台身份分开。

上游地址：`https://github.com/ludodelot/amazon-product-research-mcp`，固定修订版本为 `5615c41e13390d2c510585698cc2aed33c70eb43`。

## 可用对象与搜索

- 商品对象：`amazon-ludodelot@product=<product_id>`
  - 示例：`amazon-ludodelot@product=kindle-paperwhite`
  - 解析时直接调用上游 `get_product`，不依赖先搜索或历史会话。
  - 上游返回 `null` 时报告 `OBJECT_NOT_FOUND`；地址格式错误时报告 `OBJECT_INVALID_REF`。
  - 返回字段包括 `id`、`name`、`price`、`currency`、`rating`、`reviewCount`、`description`。
- 搜索入口：`gateway.search:amazon-ludodelot`
  - 调用上游 `search_products`，按商品名称关键词搜索，生成可解析的 `amazon-ludodelot@product=...` 引用。
  - 上游不支持分页或数量参数；适配器只在取得结果后按 `recallLimit` 截断。
  - 搜索文本会压成单行，避免被拆成多个候选。

## 部署

网关通过 `npx` 从上述固定 GitHub 修订版本安装上游包，并额外安装固定版本的 `tsx@4.23.12`，以 stdio 方式运行上游源码入口 `src/index.ts`。上游 `package.json` 没有提供可直接执行的 bin，且源码需要先编译，因此配置中使用 `npx -c` 定位临时安装目录并调用 `tsx`。

运行环境需要 Node.js 20+、npm/npx、git，以及访问 GitHub 和 npm 的网络。两个上游工具分别绑定为 `amazon_ludodelot_search_products` 和 `amazon_ludodelot_get_product`，均为 `adapter_only`，由适配器通过 `ctx.mcp.call` 调用。

## 凭据

当前无需任何凭据即可读取上游内置样例目录。上游 README 提到 `.env.example` 仅用于未来真实 API 集成说明，现有 `search_products` 与 `get_product` 使用内存样数据，不读取该配置。本文件不包含任何实际凭据。

## 未实测与限制

- 本次未实际执行网关或上游进程；部署配置基于仓库文档和源码入口推导，尚未做启动连通性测试。
- 上游数据是内置模拟商品目录，不是实时 Amazon 商品数据，因此搜索覆盖范围和商品字段内容均受样例目录限制。
- 未假设上游已发布到 npm registry，因此使用固定 GitHub 修订版本启动。
- 仅使用只读的 `search_products` 和 `get_product`，不调用任何写操作。
- 适配器未添加上游未提供的分页、实时价格或商品间关联能力。
