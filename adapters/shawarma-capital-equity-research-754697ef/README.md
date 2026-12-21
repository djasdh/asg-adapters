# Shawarma Capital Equity Research 适配器

## 上游与地址

- 上游名称：Shawarma Capital Equity Research
- 注册表标识：`net.shawarmacapital/research`
- 版本：`1.1.0`
- 远程 MCP 地址：`https://shawarmacapital.net/mcp`，传输方式为 Streamable HTTP
- 项目仓库：`https://github.com/shawarmacapital/shawarmacapital-net`
- 研究站点：`https://shawarmacapital.net/research`
- 许可：CC BY 4.0；注册表将其标注为只读研究服务

## 部署方式

`gateway.yaml` 已为四个对象分别绑定一个原生 MCP 工具实例，并通过 `extensions.shawarma-capital-equity-research-754697ef.mcp_sources` 交给适配器使用。所有上游访问均经由 `ctx.mcp.call`，未直接发起网络请求，也未调用任何写操作。

## 对象与地址

适配器支持 `${adapterId}@<type>=<id>` 形式的对象引用；网关分发时会补上适配器前缀，适配器收到的地址形如 `stock=AAPL`。

| 类型 | 地址格式 | 说明 |
| --- | --- | --- |
| `stock` | `stock=<ticker>` | 股票及公司研究资料，示例 `stock=AAPL` |
| `filing` | `filing=<accession-number>` | SEC 申报文件，示例 `filing=0000320193-24-000123` |
| `form` | `form=<ticker>` 或 `form=<accession-number>` | Form 4 内幕交易信号，示例 `form=AAPL` |
| `subtitle` | `subtitle=<id>` | 研究材料字幕或文字稿，示例 `subtitle=1` |

如果上游返回的数据中包含股票代码，非 `stock` 对象会附带指向相应 `stock` 对象的业务关联链接。上游返回的数组会包装为 `{ "items": [...] }`，其余字段保持上游原样。

## 凭据要求

注册表元数据标注 `authentication: none`，因此当前配置不需要任何凭据，也没有 `env:` 密钥占位。若上游后续启用鉴权，需要在 `gateway.yaml` 的传输配置中增加由环境变量提供的认证头，不应把实际凭据写入仓库。

## 未实测情况与注意事项

- 本次交付未对 `https://shawarmacapital.net/mcp` 进行联网 `tools/list` 或调用实测。证据节选只给出了注册表元数据和对象类别，没有提供完整的工具 Schema。
- 当前配置按对象语义使用 `get_stock`、`get_filing`、`get_form4`、`get_subtitle` 四个上游工具名及相应参数名；部署前应以上游实际 `tools/list` 结果核对这些名称和必填参数。
- 示例中的 `AAPL` 是有效股票代码格式，`0000320193-24-000123` 是有效 SEC accession number 格式；它们是否在上游当前数据中存在、以及 `subtitle=1` 是否对应真实字幕记录，均未经实测。
- 上游未提供可核实的搜索工具 Schema，因此本适配器未启用 `provides: ["search"]`，也未配置搜索入口。
- 适配器只做只读查询和格式校验，不补造对象、不推测缺失 ID；上游错误会映射为 `OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED` 或 `OBJECT_UPSTREAM_ERROR`，解析失败会映射为 `OBJECT_PARSE_ERROR`。
