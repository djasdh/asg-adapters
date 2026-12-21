# patent-fda-orange-book-breakout-orac-15c95bc9

本适配器把上游 MCP 服务 `io.github.pjrpjr/patent-fda-breakout-oracle`（版本 `1.1.2`，仓库 `pjrpjr/patent-fda-breakout-oracle`）中的两项只读分析能力映射为可独立寻址的业务对象。

## 上游与部署

- 上游本地 MCP 入口命令：`patent-fda-mcp`。
- 本适配器通过 `uvx --from git+https://github.com/pjrpjr/patent-fda-breakout-oracle@v1.1.2 patent-fda-mcp` 启动 stdio 传输，不调用上游的 x402 付费远端地址。
- 运行主机需要安装 `uv`/`uvx`，首次启动需联网拉取指定标签的源码。上游分析会访问公开的 USPTO、EPO、FDA 等数据源，因此运行期也需要相应网络访问。
- `gateway.yaml` 为两个原生工具分别绑定独立实例，并全部列入本适配器的 `mcp_sources`。

## 对象与地址

适配器前缀为 `patent-fda-orange-book-breakout-orac-15c95bc9`。

| 对象 | 地址示例 | 上游工具 | 说明 |
| --- | --- | --- | --- |
| `book` | `patent-fda-orange-book-breakout-orac-15c95bc9@book=cliffs` | `scan_fda_orange_book_cliffs` | 返回上游默认参数下实际生成的橙皮书专利悬崖与独占权扫描结果。 |
| `patent` | `patent-fda-orange-book-breakout-orac-15c95bc9@patent=US8387612B2` | `analyze_patent_design_around` | 以 `patent_id` 和 `doe_margin: 0.25` 调用，返回上游实际分析结果。 |

`book` 当前只支持固定的扫描视图 `book=cliffs`，未把扫描结果中的单个药品拆成独立引用。`patent` 的公开号按 `US8387612B2`、`EP...`、`WO...` 这类紧凑形式传入，适配器会在调用前转为大写。

本适配器不提供关键词搜索：现有上游证据没有给出可按自由文本检索专利或药品的工具 Schema，只提供了按专利公开号分析的参数证据以及橙皮书扫描入口。

## 凭据与限制

- 本地 stdio 部署不需要 API 密钥或登录凭据；未使用需要付费的远端 x402 接口。
- 上游公开数据源可能有速率限制或临时不可用。上游工具返回错误、响应无法解析或不是对象数据时，适配器会抛出错误，不会把错误包装成业务对象。
- 上述调用参数依据任务材料中的 CLI 与接口示例确定；材料未包含完整的 MCP 输入、输出 Schema。

## 未实测情况

本文件依据提供的注册信息、README 和 `pyproject.toml` 编写，未在真实网关中运行，也未联网调用上游验证以下事项：`uvx` 启动、Git 标签可拉取性、两个 MCP 工具的实际参数校验、`scan_fda_orange_book_cliffs` 的空参数行为、实际输出字段以及响应是否使用 `structuredContent`。若上游输出不是纯 JSON 文本或对象结构，需要在真实样本基础上调整解析逻辑。

上游输出仅为自动化计算与监管信息整理，不构成法律意见或正式 FTO 结论。
