# App Business Review 适配器

## 上游

- 名称：App Business Review（`com.lorchlabs/app-business-review`）
- 仓库：https://github.com/LorchZachery/app-business-review
- MCP 地址：https://appreview-mcp.lorchlabs.com/mcp
- 传输方式：Streamable HTTP（网关配置中写作 `type: http`）

## 对象与地址

全部对象都通过地址中的 ID 直接冷启动读取，不依赖之前的搜索、会话或工具列表。

| 对象 | 地址格式 | 上游读取工具 |
|---|---|---|
| `review` | `app-business-review-2ff66fb3@review=<reviewId>` | `get_review` |
| `inventory` | `app-business-review-2ff66fb3@inventory=<inventoryId>` | `get_inventory` |
| `user` | `app-business-review-2ff66fb3@user=<userId>` | `get_user` |

示例地址中的 `LorchZachery/app-business-review` 与 `LorchZachery` 来自上游公开仓库信息，仅用于展示可解析的标识格式；对应记录是否存在于上游服务需以实际部署为准。

适配器只调用上述读取工具，不调用写操作。读取结果优先使用 `structuredContent`；若上游只返回文本，则尝试按 JSON 解析，否则包装为 `{ content }`。上游错误会映射为 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `OBJECT_UPSTREAM_ERROR`。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 放入 ASG 的扩展目录，目录/扩展标识使用 `app-business-review-2ff66fb3`。
2. 将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并到网关配置。
3. 三个原生读取工具分别绑定为独立 MCP 实例，并加入该扩展的 `mcp_sources`。

## 凭据要求

公开注册信息未声明需要认证，因此网关配置没有添加认证头，也不需要环境变量占位。若上游实际启用认证，应在网关中通过 `env:NAME` 注入所需请求头，并保留适配器对 `OBJECT_AUTH_REQUIRED` 的错误映射。README 与配置中均不包含实际凭据。

## 未实测情况

本次未联网调用上游，未执行 `tools/list` 或真实对象读取。已确认的材料只有 MCP 地址、仓库说明和对象类型 `review`、`inventory`、`user`；原生工具名按 `get_review`、`get_inventory`、`get_user` 绑定，入参按 `{ id }` 传递。若上游实际工具名或入参键不同，需要同步调整 `gateway.yaml` 的 `tool` 与 `index.mjs` 中的工具映射和入参。

没有添加搜索能力：现有材料未给出可验证的列表或搜索工具及其参数。
