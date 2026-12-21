# ObjectsGrid 业务对象适配器

## 上游与地址

- 适配器 ID：`objectsgrid-2136f00a`
- 上游：ObjectsGrid MCP，`com.objectsgrid/mcp`
- 仓库：`objectsgrid/objectsgrid-mcp`
- 远端地址：`https://mcp.objectsgrid.com/mcp`
- 传输方式：MCP Streamable HTTP
- 固定上游版本：`ff7cf68d213a54a25372281313cfb5660552e6b3`

本适配器只使用上游只读工具 `get_object`，按对象类型和 ID 读取单个对象，不调用创建、更新、删除、结账、GraphQL mutation 等写操作。

## 支持的对象

| 对象类型 | 引用格式 | 说明 |
| --- | --- | --- |
| `order` | `objectsgrid-2136f00a@order=<id>` | 读取一个订单 |
| `product` | `objectsgrid-2136f00a@product=<id>` | 读取一个商品 |
| `store` | `objectsgrid-2136f00a@store=<id>` | 读取一个店铺 |

`<id>` 应为上游实际对象 ID，不能包含空白、`@`、`/`、`?` 或 `#`。适配器会把类型和 ID 转为 `get_object` 的调用参数；调用方不需要了解上游工具名或参数结构。

## 部署

将清单、入口文件和网关片段部署到支持 ASG 0.6.2 的网关。网关通过 `objectsgrid-2136f00a_get_object` 这个 MCP 源访问远端 ObjectsGrid；扩展键名与适配器 ID 保持一致。

运行环境需要提供：

```text
OBJECTSGRID_AUTHORIZATION=Bearer <ObjectsGrid API 密钥>
```

`OBJECTSGRID_AUTHORIZATION` 的完整值包含 `Bearer ` 前缀和密钥。该值只应放在网关环境变量或密钥管理系统中，不要写入仓库、清单或本文档。

## 凭据与权限要求

读取 `order`、`product`、`store` 需要 ObjectsGrid API 密钥。上游文档说明 `get_object` 需要密钥，并且读取结果受账号访问策略约束；没有密钥或密钥无权读取目标对象时，上游会返回错误，适配器分别转换为 `OBJECT_AUTH_REQUIRED` 或 `OBJECT_NOT_FOUND`。

上游无需密钥即可列出对象类型、查看类型描述和查询参考数据，但这些是元数据或参考数据，不是本适配器声明的订单、商品、店铺业务对象。因此本适配器不提供无凭据的业务对象示例，也没有把元数据包装成业务对象。

## 搜索能力

本适配器不提供 `search` 引擎。上游的对象查询工具 `query_objects` 同样需要 API 密钥，且当前材料没有给出其完整输入输出约定；公开的 `list_types`、`describe_type` 只返回类型定义，不能用于搜索实际订单、商品或店铺，因此没有声明搜索能力。

## 关联关系

当前没有返回 `links`。材料未给出订单、商品、店铺对象中可稳定解析的外键字段或关联 ID 格式，因此不猜测商品、订单、店铺之间的引用关系。

## 未实测情况

当前没有可用的 ObjectsGrid 凭据，以下内容未在真实账号上实测：

1. `get_object` 需要 `{ "type": "...", "id": "..." }` 调用参数，这一点依据上游工具说明和常见接口约定编写；未验证上游是否要求 ID 为数字、是否接受字符串形式。
2. 响应可能是直接的业务对象，也可能包在 `object` 或 `data` 字段中；适配器兼容这几种结构，但未验证真实响应采用哪一种。
3. 清单中的示例 `order=123`、`product=123`、`store=123` 仅表示 ID 位置和格式，不代表 ObjectsGrid 中真实存在这些 ID。实际使用时请替换为上游返回的真实 ID。
4. 错误分类依据上游返回的错误文本或 HTTP 状态描述进行关键词判断；真实错误文案未验证，无法识别时会返回 `OBJECT_UPSTREAM_ERROR`。
5. 网关是否按预期把 `OBJECTSGRID_AUTHORIZATION` 的值完整注入 `Authorization` 头，需要在目标网关环境中验证。
