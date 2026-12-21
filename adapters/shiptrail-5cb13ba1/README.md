# shiptrail-5cb13ba1

Shiptrail 上游 MCP 的只读 ASG 适配器，暴露港口、单船和当前船队态势三类业务对象。

## 上游与地址

- 上游：`io.shiptrail/shiptrail`，版本 `1.0.9`，仓库 `https://github.com/npqk4vrzsx-gif/shiptrail-mcp`。
- 远端地址：`https://shiptrail.io/mcp`，Transport 为 Streamable HTTP。
- 托管服务，无需本地安装 npm 包或启动子进程。

## 对象与定位

| 对象 | 地址格式 | 实际示例 | 上游工具 |
|---|---|---|---|
| `place` | `shiptrail-5cb13ba1@place=<UN/LOCODE>` | `shiptrail-5cb13ba1@place=NLRTM` | `get_port` |
| `shipment` | `shiptrail-5cb13ba1@shipment=<9位MMSI>` | `shiptrail-5cb13ba1@shipment=353136000` | `get_ship` |
| `trend` | `shiptrail-5cb13ba1@trend=current` | `shiptrail-5cb13ba1@trend=current` | `get_trends` |

- `place` 将 UN/LOCODE 转为大写后读取港口到离港、锚泊候泊等数据；优先以 `port` 参数调用 `get_port`，若上游返回参数校验错误则回退为 `locode` 参数。
- `shipment` 只接受完整九位 MMSI，并以字符串传给 `get_ship`，避免丢失前导位。
- `trend=current` 读取当前态势快照，不依赖其他对象或历史调用。
- 所有对象均可冷启动直接 `fetch/resolve`，不依赖先前搜索、工具列表、会话或对话。

## 部署与凭据

- 将 `gateway.yaml` 中的 `search.sources` 和 `extensions.shiptrail-5cb13ba1` 合入 ASG 网关配置。
- `adapter_only: true` 表示这些上游工具仅由适配器内部调用，不直接暴露为网关工具。
- 官方 README 声明无需 API Key、账号或登录；因此远端 transport 未配置认证头，也未写入任何凭据或密钥占位。
- 若上游后续改为需要认证，应在网关配置中使用 `env:变量名` 形式提供请求头，不要把实际凭据写入仓库。

## 错误与搜索

- 非法地址抛 `OBJECT_INVALID_REF`。
- 上游明确返回未找到时抛 `OBJECT_NOT_FOUND`；其他上游失败、限流、网络或解析失败抛 `UPSTREAM_ERROR`，不把错误文本当作对象数据。
- 上游限制较严格（按地址和网络限流，部分工具调用消耗多个单位）；本适配器只读、不自动重试，429 等错误会按上游错误抛出。
- 未声明 `search` 能力：节选材料没有提供 `search_ports`、`search_ships` 的完整输入输出 Schema，无法可靠地从搜索结果生成对象引用。

## 未实测说明

本次仅依据题面提供的 README 节选与服务器元数据编写，未联网调用 `https://shiptrail.io/mcp`。`get_port` 的参数名、`get_ship` 的 MMSI 类型以及三个工具的实际响应字段未在材料中给出完整 Schema，因此实现保留了参数兼容回退，并只对结构化对象做基础校验，不猜测或拼接上游字段。若上游实际接口与节选描述不同，需要在联网环境中验证后再调整。
