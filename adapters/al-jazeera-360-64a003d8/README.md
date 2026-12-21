# Al Jazeera 360 适配器

适配器 ID：`al-jazeera-360-64a003d8`

## 上游

- 平台：Al Jazeera 360（`https://www.aljazeera360.com`）。
- 上游 MCP 服务：`io.github.ahmedaminsa/aljazeera360-mcp-server`，版本 `2.5.0`。
- 上游仓库：`https://github.com/ahmedaminsa/aljazeera360-mcp-server`。
- 托管 MCP 地址：`https://aljazeera360-mcp.ahmed-26d.workers.dev/mcp`。
- 上游是社区项目，并非 Al Jazeera 官方服务；本适配器也是独立实现，与平台及上游作者无隶属或背书关系。

## 提供的对象

| 对象类型 | 地址格式 | 上游工具 | 说明 |
| --- | --- | --- | --- |
| `chat` | `al-jazeera-360-64a003d8@chat=Talk Show` | `browse_section` | 读取上游文档中列出的 `Talk Show` 栏目。 |
| `podcast` | `al-jazeera-360-64a003d8@podcast=Podcast` | `browse_section` | 读取上游文档中列出的 `Podcast` 栏目。 |

两个栏目 ID 均直接来自上游 README 的 Sections 表。适配器将栏目响应的对象原样作为对象数据返回；若上游返回数组，则包装为 `{ "items": [...] }`。空响应、错误响应或非对象/数组响应会作为读取失败处理。

当前未提供单集或单个视频的独立地址。材料中没有给出可验证的视频 ID 格式或真实 ID 样例，因此不猜测接口参数、不伪造 ID，也不把栏目内容拆成无法从上游直接解析的引用。当前也未提供搜索入口，因为无法根据已确认的信息把搜索结果稳定映射到 `chat`、`podcast` 两种对象。

## 部署

将四个文件放在同一适配器目录中，并由 ASG 加载 `asg-extension.json`。`gateway.yaml` 在 `search.sources` 中注册一个适配器专用（`adapter_only: true`）的远程 MCP 工具源，源键为 `aj360_browse_section`；`extensions.al-jazeera-360-64a003d8.mcp_sources` 引用该源。适配器代码只调用这个源，不直接访问 Al Jazeera 360 的 HTTP API。

`timeout_ms` 设置为 60000，以容纳上游托管实例冷启动时较慢的首次响应。

## 凭据要求

上游 README 的托管实例连接示例不需要 MCP 客户端提供认证信息，本适配器也未在 `gateway.yaml` 中配置认证头或密钥。

若自行部署上游服务，平台 API 所需的配置属于上游部署方的责任，不属于本适配器。如果上游托管地址之后要求认证，应在上游/网关侧通过 `env:变量名` 引用密钥，不要写入本仓库或输出文件。

## 错误与只读性

- 地址格式错误或地址中的栏目与对象类型不匹配时，抛出 `OBJECT_INVALID_REF`。
- 上游工具报错、返回错误载荷、空栏目或无法解析的内容时，抛出 `OBJECT_NOT_FOUND` 或其他读取错误。
- 适配器只调用只读工具 `browse_section`，不调用任何写操作。

## 未实测说明

本适配器依据任务提供的上游 README、项目元数据与 MCP 远程地址编写，未经真实网络调用验证。上游工具的实际参数名、返回字段和数组/对象形态未在材料中完整给出，因此实现采用最小假设：参数名为 `section_id`，响应为 MCP 文本 JSON 或 `structuredContent`。若上游实际响应与这些假设不同，需要根据真实调用结果调整解析逻辑。
