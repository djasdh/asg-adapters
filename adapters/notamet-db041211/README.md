# NOTAMET 适配器

## 上游与地址

- 上游：NOTAMET，仓库 `elCanosail/notamet`，服务标识 `com.notamet/notamet`，版本 `1.0.0`。
- MCP 地址：`https://notamet.com/api/mcp`，传输方式为 Streamable HTTP。
- 本适配器地址前缀：`notamet-db041211@`。
- 适配器不访问其他网络地址，所有数据读取均经 `ctx.mcp.call` 转发至上述 MCP 服务。

## 凭据要求

- 上游说明 `tools/call` 需要 NOTAMET API key，key 在 `https://notamet.com/account` 创建，格式为 `nm_live_…`。
- 部署时设置环境变量 `NOTAMET_API_KEY`，值为完整的密钥；网关配置只使用 `env:NOTAMET_API_KEY` 占位，不在仓库或本文件中保存实际凭据。
- 未设置或无效的凭据会导致工具调用失败；适配器会把上游返回的鉴权类错误标记为 `OBJECT_AUTH_REQUIRED`。
- 目录类 MCP 方法无需凭据，但本适配器不使用目录方法。

## 对象与示例

- `flight=<ICAO>`：读取该机场当前 METAR 与 TAF。示例：`notamet-db041211@flight=EDDF`。
- `route=<起飞机场>-<目的机场>`：读取两点之间的航线简报。示例：`notamet-db041211@route=EDDF-KJFK`。
- `climate=<ICAO>[/<月份>]`：读取机场气候常年值，月份为 1–12，可省略。示例：`notamet-db041211@climate=EDDF/7`。
- 对象间的 `links` 指向可由同一适配器直接解析的气候或航班对象。
- 未提供搜索能力：现有材料中没有可核实的站点、机场或通告搜索工具及其参数 Schema。
- 未实现 `subtitle` 对象：材料只给出了名称，没有可核实的上游工具、参数或返回结构，因此没有用占位对象冒充数据。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 放入扩展目录，入口为 `index.mjs`。
2. 将 `gateway.yaml` 中 `search.sources` 的四个源和 `extensions.notamet-db041211` 合并到网关配置；源键名保持唯一。
3. 为网关进程设置 `NOTAMET_API_KEY`。
4. 通过网关调用 `notamet-db041211@flight=EDDF` 验证凭据与返回结构。

四个源分别绑定原生工具 `get_metar`、`get_taf`、`get_route_briefing`、`get_climate_normals`，适配器内部参数分别为 `{station}`、`{station}`、`{departure, arrival}`、`{station, month?}`。

## 未实测情况

- 本次未对 `https://notamet.com/api/mcp` 发起实际调用，也未验证所给示例在有效密钥下能否返回数据。
- 材料只包含 MCP 注册表卡片，未包含 `tools/list`、输入 Schema 或成功响应样本；上述原生工具名和参数名是依据服务描述作出的实现假设，部署前必须对照上游工具清单与实际响应核对。
- 未验证上游在缺少密钥、密钥无效、机场不存在、月份不受支持时的具体错误文本；适配器只能按常见关键词映射错误码，其他上游错误会使用 `UPSTREAM_ERROR`。
- 未验证上游对额外参数、月份格式以及 METAR/TAF 返回纯文本还是结构化对象的处理方式；当前代码同时兼容 `structuredContent` 与文本 JSON，纯文本会包装为 `{text}`。
- 未执行真实网关加载与端到端探测。
