# RoboSystems 图谱适配器

适配器 ID：`robosystems-bridge-953f4594`。本适配器把 RoboSystems MCP Bridge 的图谱目录映射为只读、可独立寻址的图谱对象。

## 上游与地址

- 上游项目：RoboSystems MCP Bridge（`ai.robosystems/mcp-bridge`，npm 包 `@robosystems/mcp@1.1.1`）
- 上游仓库：https://github.com/RoboFinSystems/robosystems-mcp-bridge
- 使用接口：托管 MCP 的“所有图谱”端点 `https://api.robosystems.ai/v1/mcp/graphs`
- 协议：MCP Streamable HTTP，认证头为 `X-API-Key`
- 文档：https://robosystems.ai/docs/technical/the-mcp-bridge

本适配器直接连接托管 HTTP 端点，不经过本地 stdio 桥接包，也不需要安装 Node.js 或 npm 包。

## 对象与引用

| 对象 | 地址示例 | 说明 |
| --- | --- | --- |
| 图谱 `graph` | `robosystems-bridge-953f4594@graph=sec` | 单个图谱的元数据记录，内容来自上游 `list-graphs` |
| 图谱集合 `collection` | `robosystems-bridge-953f4594@collection=graphs` | 当前密钥可访问的全部图谱，`data.items` 中每项都是可解析的图谱引用 |

`sec` 是上游文档中公开 SEC 仓库的图谱别名；该示例实际能否读取仍取决于当前账户和 API 密钥的权限。其他图谱请使用 `list-graphs` 返回的图谱 ID 或别名。

集合对象只返回图谱引用，不把图谱记录复制进每一项。单个图谱对象通过 `links.graphs` 关联回完整图谱集合。

## 部署与凭据要求

1. 在网关运行环境中设置 `ROBOSYSTEMS_API_KEY`，值为 RoboSystems 应用“Settings → API Keys”中创建的密钥。不要把密钥写入 YAML、镜像或仓库。
2. 使用随附的 `gateway.yaml` 部署。网关只绑定原生工具 `list-graphs`，并通过 HTTP 头 `X-API-Key: env:ROBOSYSTEMS_API_KEY` 传递密钥；密钥不会出现在 URL 中。
3. `ROBOSYSTEMS_API_KEY` 必须是账户级密钥，才能访问 `/v1/mcp/graphs` 并枚举账户可访问的全部图谱。仅绑定单一图谱的密钥需要 `ROBOSYSTEMS_GRAPH_ID`，不适用于本适配器的图谱目录接口。
4. 本适配器不使用 OAuth，也不需要浏览器登录。若密钥缺失、无效或无权访问，读取会失败，并在可识别时返回 `OBJECT_AUTH_REQUIRED`。

## 只读范围

- 仅调用只读工具 `list-graphs`。
- 未绑定 `call-write-tool` 或任何写操作，不修改图谱、账簿或文件。
- 未提供搜索能力：`list-graphs` 是图谱枚举接口，不是对财务内容的查询搜索；在材料未给出具体图谱读工具名称与参数 Schema 的情况下，不猜测或暴露 `call-read-tool`。

## 为什么只暴露图谱对象

材料能确认的可读数据是图谱目录：每个图谱都有可传递的 ID 或别名。材料没有给出 `book`、`filing` 等具体业务记录的读取工具名称、输入 Schema 或响应 Schema，因此没有用推测接口伪造这些对象；`access-token` 与 `api` 属于接入配置概念，也不是适合直接暴露的业务对象。待上游明确图谱内读工具及其 Schema 后，可再增加相应对象。

## 未实测情况

本适配器在编写时没有可用的 RoboSystems API 密钥，未对托管端点执行真实调用，因此以下内容尚未经过联调验证：

- `ROBOSYSTEMS_API_KEY` 对 `/v1/mcp/graphs` 的实际授权结果；
- `list-graphs` 的实际 JSON 字段名和列表容器结构；
- `sec` 等图谱别名在当前账户下的实际可见性；
- 网关对 MCP 文本错误或 HTTP 认证错误的最终错误包装形式。

实现会读取 `structuredContent`，否则解析文本内容中的 JSON，并兼容顶层数组以及 `graphs`、`items`、`results` 列表字段（包括位于 `data` 或 `result` 下的情况）。如果上游响应结构与这些形式都不同，适配器会明确报错，而不会返回空集合或伪造图谱。
