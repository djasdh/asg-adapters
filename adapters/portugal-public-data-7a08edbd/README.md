# portugal-public-data-7a08edbd

葡萄牙公共数据只读适配器。上游为开源项目 `ThiagoJacobLannes/portugal-mcp`（PyPI 包 `portugal-mcp`，版本 `0.10.3`），托管 MCP 地址为：

`https://mcp.thiagolannes.com/portugal`

## 提供的对象

| 对象 ref | 上游工具 | 内容 |
| --- | --- | --- |
| `portugal-public-data-7a08edbd@contract=summary` | `public_contracts_summary` | Portal BASE 公共合同汇总 |
| `portugal-public-data-7a08edbd@transit=operators` | `transit_operators` | 公共交通运营方目录 |
| `portugal-public-data-7a08edbd@weather=warnings` | `weather_warnings` | IPMA 天气预警汇总 |

三个地址均为固定地址，可以冷启动直接 `fetch`，不依赖搜索历史、会话或工具列表。上游返回的列表或明细作为行内数据保留在对应对象的 `data` 中；适配器不编造单条记录的 ID，也不生成无法解析的链接。

## 上游与部署

- 上游公开数据来源包括 IPMA（天气）、IMPIC / Portal BASE（公共合同）以及葡萄牙各公共交通运营方的 GTFS 数据。
- 网关片段默认通过官方托管端点 `https://mcp.thiagolannes.com/portugal` 以 Streamable HTTP 访问上游，超时 30 秒。
- 上游亦提供 `stdio` 方式：`uvx portugal-mcp@0.10.3`，可用环境变量 `PORTUGAL_MCP_FEATURES` 控制加载的功能。如改用本地方式，应将各 `mcp_source` 的 `transport` 替换为对应的 `stdio` 配置。
- 适配器只调用读取工具，不调用任何写操作。

## 凭据要求

所声明的三个对象和网关片段不需要凭据、API Key 或账号。网关片段未配置任何密钥，也未包含实际凭据。

## 未实测情况与限制

- 本次交付未对上游进行联网实测，也未执行真实 `tools/call`。
- 注册表证据只给出了工具名称和能力描述，没有给出这三个工具的完整输入 Schema 与返回 Schema。因此适配器只实现无参数调用的汇总/目录视图，不提供关键字搜索、过滤、分页或按单条业务 ID 定位；调用时传入空参数 `{}`。
- 如果上游后续要求必填参数，或调整了工具名称、无参调用行为、返回结构，适配器会以 `OBJECT_UPSTREAM_ERROR` 或 `OBJECT_INVALID_RESPONSE` 报错，而不会返回伪造数据。
- 返回对象中的字段名称、语言和排序完全沿用上游响应，README 未对具体字段作额外承诺。
- 托管端点的可用性、限流策略和上游数据更新频率未在本次交付中验证。
- 上游项目声明与数据来源方无关联；使用时应遵守各数据来源的许可与署名要求。
