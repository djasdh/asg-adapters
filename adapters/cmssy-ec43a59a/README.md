# Cmssy 单源适配器（cmssy-ec43a59a）

## 上游与来源

- 上游：Cmssy，托管式无头 CMS，内置商务能力。
- 仓库：`cmssy-io/cmssy-mcp`，材料中的 revision 为 `b6b1cb1e4e4d53774e0e9047a66a0ae40e9bc3b3`。
- 注册表包：`@cmssy/mcp-server@0.159.0`（stdio）。
- 托管 HTTP 地址：`https://api.cmssy.io/mcp`。该地址使用 `Authorization: Bearer cs_...`；本适配器的网关配置统一选择固定版本的 npm stdio 启动方式，不直接使用该 HTTP 地址。

本适配器只读，只绑定 `list_forms`、`get_form`、`list_orders`、`get_order`、`list_products`，不调用创建、更新、删除、退款、发货等写操作。

## 凭据要求

所有对象都需要 Cmssy 工作区授权，没有免凭据的公开对象。部署前设置：

- `CMSSY_API_TOKEN`：Cmssy API Token，在 Dashboard > API Tokens 创建，值以 `cs_` 开头。
- `CMSSY_WORKSPACE_ID`：stdio 服务要求的工作区 ID，在 Workspace Settings > General 获取。

这两个变量只通过 `env:NAME` 占位传给网关，不要写进仓库或清单文件。材料未提供可用凭据，本文不包含任何实际令牌。上游默认 API 基地址为 `https://api.cmssy.io`，本适配器未覆盖 `CMSSY_API_URL`。

## 部署

将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入网关的扩展目录并注册 `gateway.yaml`。网关会通过 `npx -y @cmssy/mcp-server@0.159.0` 启动每个原生工具实例，因此运行环境需要可访问 npm，并已配置上述两个环境变量。

## 对象与引用

引用中的工作区部分采用上游 README 描述的工具参数格式 `orgSlug/workspaceSlug`，随后是业务对象 ID：

- 表单：`cmssy-ec43a59a@form=<orgSlug>/<workspaceSlug>/<formId>`
- 订单：`cmssy-ec43a59a@order=<orgSlug>/<workspaceSlug>/<orderId>`
- 商品：`cmssy-ec43a59a@product=<orgSlug>/<workspaceSlug>/<productId>`

清单中的示例使用 `acme/store` 和 UUID 形式的占位 ID，只展示可解析格式，不代表真实存在的记录。实际使用时请将工作区前缀替换为令牌可访问的工作区，可从 Cmssy 控制台或上游 `list_workspaces` 获知。

解析行为：

- 表单调用 `get_form`，订单调用 `get_order`。参数先尝试 `formId`/`orderId`，如果上游返回参数校验错误再尝试 `id`；工作区始终以完整 `orgSlug/workspaceSlug` 传入 `workspace`。
- 商品调用 `list_products`，以 `workspace` 逐页扫描并用 `id`、`productId`、`product_id` 或 `_id` 匹配目标商品；识别到 `nextCursor`、`cursor` 类字段时通过 `cursor` 请求下一页，最多扫描 20 页。
- 上游工具错误会抛出异常；鉴权类错误标记为 `OBJECT_AUTH_REQUIRED`，明确的未找到标记为 `OBJECT_NOT_FOUND`，地址格式错误标记为 `OBJECT_INVALID_REF`。
- 不返回 `links`，因为材料未给出表单、订单、商品之间可直接寻址的关联对象。

## 搜索能力

未声明 `provides: ["search"]`，也未提供 `engine`。材料只确认存在列表工具，没有给出可用于查询的关键词、过滤字段或分页 Schema；因此没有猜测搜索参数，也没有用本地全量扫描冒充上游搜索。调用方应直接使用已知的对象引用。

## 未实测与限制

- 本适配器依据注册表信息、上游 README 节选和导入的工具名称编写，未在真实 Cmssy 工作区中联调，也未验证具体返回字段。
- `get_form`、`get_order` 的 ID 参数名依据同类工具命名推断并做了单次回退；若上游实际使用其他参数名，需要调整 `GET_SPECS`。
- 商品没有单独读取工具，只能依赖 `list_products` 的默认分页。若上游分页字段不叫 `cursor`、默认页之外还有不可达记录或商品超过 20 页，可能返回 `OBJECT_NOT_FOUND`。
- 未绑定 `list_forms`、`list_orders` 和 `list_products` 对应的集合对象；它们仅作为原生工具的实例存在，服务当前三个单对象类型。
- 上游工具会按调用者的工作区角色返回或拒绝数据；令牌权限不足、令牌过期或工作区不匹配时，解析会失败。
