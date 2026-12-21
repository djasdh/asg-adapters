# SWAPI.build 星球大战适配器

适配器 ID：`star-wars-swapi-build-13f2ac56`

## 上游

- 服务：Star Wars API & MCP server（SWAPI.build）
- MCP 地址：`https://swapi.build/mcp`
- 传输方式：Streamable HTTP
- 认证：上游文档明确为只读、无需认证，不需要 API Key 或访问令牌
- 仓库：`https://github.com/eldermoraes/swapi.build`

## 对象与地址

适配器提供六类可独立寻址的业务对象，访问时使用记录 ID：

| 对象类型 | 上游资源 | 地址示例 | 说明 |
| --- | --- | --- | --- |
| `film` | `FILMS` | `star-wars-swapi-build-13f2ac56@film=1` | 电影；上游 README 明确 `1` 为 A New Hope |
| `person` | `PEOPLE` | `star-wars-swapi-build-13f2ac56@person=1` | 人物 |
| `planet` | `PLANETS` | `star-wars-swapi-build-13f2ac56@planet=1` | 星球 |
| `species` | `SPECIES` | `star-wars-swapi-build-13f2ac56@species=1` | 物种 |
| `starship` | `STARSHIPS` | `star-wars-swapi-build-13f2ac56@starship=1` | 飞船 |
| `vehicle` | `VEHICLES` | `star-wars-swapi-build-13f2ac56@vehicle=1` | 载具 |

对象通过上游 `sw_get` 按资源与 ID 读取。返回记录中的 `url` 末尾数字为记录 ID；无法解析出有效 ID 的搜索结果不会生成引用。

## 搜索

搜索入口 ID 为 `gateway.search:star-wars-swapi-build-13f2ac56`。

搜索会对六类资源分别调用上游只读工具 `sw_search`，再交错合并结果，避免单一资源占满召回数量。结果文本为单行，包含对象类型、名称或片名、引用标识以及记录中的部分标量字段。未调用任何写操作，也未使用 `sw_random`、MCP Resources、Prompts 或 Skills 接口。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入适配器目录。
2. 将 `gateway.yaml` 中的 `search.sources` 和 `extensions` 片段合并到网关配置。
3. 网关按 `https://swapi.build/mcp` 直接建立远端 MCP 连接，无需安装额外 npm 包或启动本地子进程。
4. `index.mjs` 为无外部依赖的单文件 ESM，运行环境需支持原生 `fetch` 的 MCP 调用封装以及 ESM。

## 凭据要求

无需凭据。配置中未包含任何密钥、令牌或 `env:` 引用。

## 未实测说明

本次仅依据所给 README、服务器元数据和适配器契约编写，未向 `https://swapi.build/mcp` 发起真实调用。实现兼容 MCP `structuredContent` 与文本 JSON 两种工具结果承载方式，并兼容常见的结果包装字段；如果上游实际返回的包装结构与文档描述不同，可能需要调整响应解析。示例中仅 `film=1` 由上游 README 直接注明，其余对象示例按同一记录 ID 规则给出，部署前建议实际调用确认。
