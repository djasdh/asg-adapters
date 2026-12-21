# HowToBuyETF ETF 数据适配器

适配器 ID：`com-howtobuyetf-etf-data-376f9b99`。本适配器通过 HowToBuyETF 托管的远程 MCP 服务，提供 ETF 目录搜索、ETF 档案读取、ETF 业绩与风险指标读取、发行人档案读取四类原子能力。

## 业务输入

| 能力 | 输入 | 说明 |
|---|---|---|
| ETF 搜索 | 查询文本 `query` | 由搜索运行时传入，用于调用上游 `search_etfs`。 |
| ETF 档案 | 引用 `com-howtobuyetf-etf-data-376f9b99@etf=<ticker>` | `ticker` 为交易所代码或上游可接受的上市代码，例如 `VOO`、`CSPX`、`069500`。 |
| ETF 指标 | 引用 `com-howtobuyetf-etf-data-376f9b99@metric=<ticker>` | 与 ETF 档案使用同一代码定位，不需要先搜索或取得内部 ID。 |
| 发行人档案 | 引用 `com-howtobuyetf-etf-data-376f9b99@profile=<issuer>` | `issuer` 为发行人名称，例如 `Vanguard`。名称含空格时需 URL 编码，例如 `BlackRock%20iShares`。 |

对象地址只接受 `etf=`、`metric=`、`profile=` 三种类型。ETF 与指标代码会校验格式；发行人名称会进行 URL 解码并拒绝控制字符。

## 业务输出

### 搜索

`engine.runtime.search` 返回：

```js
{
  ok: true,
  latencyMs: 123,
  results: [
    {
      ref: "com-howtobuyetf-etf-data-376f9b99@etf=VOO",
      text: "VOO · Vanguard S&P 500 ETF · NYSE Arca · USD · TER 0.03% · AUM 1000000000000"
    }
  ]
}
```

- 每个候选是一行文本，不包含换行符。
- `ref` 可直接交给对象读取，不依赖之前的搜索会话。
- 上游返回多行或重复代码时，适配器会去重并保持上游顺序。
- 若上游没有返回结果数组，搜索返回 `{ ok: false, error: { kind: "api", message } }`。

### ETF 档案

返回 `type: "etf"`，`data` 为上游 `get_etf` 返回的 ETF 记录。适配器会校验响应中出现的 `ticker` 与请求一致；若上游明确返回了不同的代码，则抛出 `OBJECT_NOT_FOUND`。

顶层 `links` 提供：

- `links.metric`：同代码的业绩与风险指标对象。
- `links.profile`：当 ETF 记录包含非空 `issuer` 时，指向对应发行人档案。

链接只提供地址，不预取。

### ETF 指标

返回 `type: "metric"`，`data` 为上游 `get_etf_performance` 返回的指标对象。顶层 `links.etf` 指向同一代码的 ETF 档案。

### 发行人档案

返回 `type: "profile"`，`data` 为与请求名称精确匹配的发行人对象。

`get_issuer` 可能返回单个对象、数组或包装对象。适配器从 `data`、`issuers`、`results`、`items`、`issuer`、`profile` 等常见包装中提取候选，并按 `name`、`issuer`、`issuer_name`、`title` 与请求名称做忽略大小写和多余空白的精确比较。只有一个精确匹配时才返回；没有精确匹配抛出 `OBJECT_NOT_FOUND`，多个精确匹配抛出 `OBJECT_AMBIGUOUS`，不会把近似匹配的第一项当作目标。

## 上游工具与中间转换

| 适配器能力 | 上游 MCP 工具 | 调用参数 | 中间转换 |
|---|---|---|---|
| 搜索 | `search_etfs` | `{ query }` | 从 `data`、`items`、`results`、`etfs` 或嵌套结果数组提取记录，取 `ticker` 生成 `etf` 引用和单行摘要。 |
| ETF 档案 | `get_etf` | `{ ticker }` | 解包 `etf`、`data`、`item` 或直接对象；校验代码；生成 `metric` 与可选 `profile` 链接。 |
| ETF 指标 | `get_etf_performance` | `{ ticker }` | 解包 `metrics`、`performance`、`data`、`item` 或直接对象；校验代码；生成 `etf` 链接。 |
| 发行人档案 | `get_issuer` | `{ issuer }` | 提取候选发行人对象，按名称精确匹配后返回唯一对象。 |

上游响应优先读取 MCP 的 `structuredContent`；不存在时解析 `content` 中的文本 JSON。上游工具返回 `isError` 时会作为错误处理，不会当作业务对象。错误文本包含未授权、API Key、401、403 等特征时映射为 `OBJECT_AUTH_REQUIRED`；包含未找到、404 等特征时映射为 `OBJECT_NOT_FOUND`；其他上游错误映射为 `OBJECT_UPSTREAM_ERROR`。

说明：任务摘录给出了工具名称和职责，但没有给出这四个工具的完整入参 JSON Schema。上表参数名是依据工具说明做出的最小映射，必须在有有效 API Key 的环境中实测确认；若实际字段名不同，只需调整 `index.mjs` 中对应的调用参数，不应在业务层暴露上游内部 ID。

## 错误与边界

- 非法地址、未知对象类型、空标识或非法代码格式抛出 `OBJECT_INVALID_REF`。
- 上游明确表示目标不存在，或返回对象代码与请求不一致，抛出 `OBJECT_NOT_FOUND`。
- 发行人存在多个精确同名候选时抛出 `OBJECT_AMBIGUOUS`。
- 凭据缺失、无效或权限不足时抛出 `OBJECT_AUTH_REQUIRED`。
- 搜索失败返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 适配器不把上游工具错误包装成空对象，不伪造 ID，不预取关联对象，也不在适配器内做跨对象组合、筛选、分析或导出；这些工作由 Agent 在 Python 中基于返回对象完成。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展包目录。
2. 在网关环境中设置 `HOWTOBUYETF_API_KEY`，值为 HowToBuyETF 的 API Key。`gateway.yaml` 只使用 `env:HOWTOBUYETF_API_KEY` 占位，不包含实际凭据。
3. 将 `gateway.yaml` 合并到网关配置。四个原生工具分别绑定为四个 `adapter_only` 的 MCP 源，并全部列入扩展的 `mcp_sources`。
4. 网关需要能够访问 `https://howtobuyetf.com/mcp`。本适配器使用远程 Streamable HTTP，不需要安装 npm 包或本地启动命令。

## 凭据要求

HowToBuyETF 托管 MCP 端点的服务声明要求鉴权：`Authorization: Bearer <API key>` 或 `X-API-Key: <API key>`。本适配器使用 `X-API-Key`，因此 `HOWTOBUYETF_API_KEY` 应填写原始 API Key，不需要自行加 `Bearer ` 前缀。

该上游没有无凭据即可读取的公开动态数据示例；未配置有效 Key 时，搜索和对象读取都会失败。仓库中的 50 只 ETF 样例仅用于理解字段和格式，本适配器不读取仓库静态文件，也不把样例冒充实时上游数据。

## 未实测情况

当前交付环境没有 HowToBuyETF API Key，因此以下内容均未对线上端点实测：

- `search_etfs`、`get_etf`、`get_etf_performance`、`get_issuer` 四个工具的实际入参字段和完整响应包装结构。
- 实际搜索结果的排序、分页字段和默认返回条数。
- `get_issuer` 实际返回的是单个发行人对象、发行人数组，还是带 ETF 列表的包装对象。
- 无权限、Key 过期、配额耗尽等场景下上游错误文本的具体措辞。

已依据仓库样例确认的字段包括：ETF 的 `ticker`、`name`、`isin`、`issuer`、`exchange`、`currency`、`ter`、`aum_usd` 等；发行人名称样例包括 `Vanguard`、`BlackRock iShares`。上线前应使用有效 Key 对搜索、ETF 档案、ETF 指标、发行人档案四条链路各做一次端到端验证。
