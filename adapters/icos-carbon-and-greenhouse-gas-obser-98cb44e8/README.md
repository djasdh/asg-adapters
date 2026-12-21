# ICOS 温室气体变量适配器

## 上游与身份

- 平台：ICOS Carbon Portal 的 MCP 服务，平台标识为 `doi`。
- 上游服务：`eu.icos-cp/icos`，版本 `0.3.0`。
- 上游仓库：<https://github.com/ICOS-Carbon-Portal/icos-mcp>
- 上游 MCP 地址：<https://mcp.icos-cp.eu/mcp>，传输方式为 Streamable HTTP。
- 适配器 ID：`icos-carbon-and-greenhouse-gas-obser-98cb44e8`。该 ID 与本适配器生成的引用前缀一致，不与上游平台或仓库身份混用。

## 提供的能力

本适配器只使用上游只读工具 `search_variables`，提供关键词搜索，以及可按引用独立读取的 `carbon` 对象，表示 ICOS 公开数据中的温室气体观测变量。

引用格式：

```text
icos-carbon-and-greenhouse-gas-obser-98cb44e8@carbon=<encoded-variable-id>
```

材料中明确出现的变量示例为 `ch4`，因此可用引用为：

```text
icos-carbon-and-greenhouse-gas-obser-98cb44e8@carbon=ch4
```

解析引用时，适配器会冷启动调用 `search_variables({ query: <变量 ID> })`，再按返回记录中的变量 ID 精确匹配；不依赖之前的搜索、工具列表或会话。变量 ID 会经过 URL 百分号编码。

未开放 `observation`、`answer`、`citation` 等其他对象：现有材料只说明了工具名称和用途，没有给出这些工具完整的输入参数、输出结构或可用于冷启动的真实 ID。为避免猜测接口或伪造引用，本适配器不声明这些能力。上游统计和引用能力仍需在取得对应 Schema 并实测后再扩展。

## 目录与部署

将以下文件放入 ASG 0.6.2 的适配器目录：

- `asg-extension.json`
- `index.mjs`
- `gateway.yaml` 中对应的 `search.sources.icos_carbon_search_variables` 和 `extensions.icos-carbon-and-greenhouse-gas-obser-98cb44e8` 片段

本适配器直接连接远端 HTTP MCP 服务，不需要安装或启动本地上游包，也不需要 Node 额外依赖。`gateway.yaml` 仅绑定上游的 `search_variables`，超时为 30 秒。

## 凭据要求

上游默认配置提供公开存储，查询公开变量不需要凭据。上游也支持通过配置启用 OAuth、存储令牌或 Keycloak 组授权；这些受保护存储不在本适配器的已验证能力内。当前网关配置没有携带认证头，因此如果目标部署要求 OAuth 或令牌，需要由部署方在网关传输配置中补充授权信息；不得把实际凭据写入仓库。

## 搜索与错误处理

搜索入口为 `gateway.search:icos-carbon-and-greenhouse-gas-obser-98cb44e8`。它把用户查询作为 `query` 传给 `search_variables`，最多返回 `recallLimit` 条结果，默认 10 条、上限 50 条，并对结果去重。每条结果包含可解析的 `carbon` 引用和单行文本。

上游返回错误、响应无法解析或网络调用失败时，搜索返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。引用无法识别时抛出 `OBJECT_INVALID_REF`，上游调用或解析失败时抛出 `OBJECT_UPSTREAM_ERROR`，变量不存在时抛出 `OBJECT_NOT_FOUND`。所有调用均为只读。

## 未实测情况

本次交付未连接线上服务实际执行。上游文档说明了 `search_variables` 的查询语义以及 `methane` 可找到 `ch4`，但提供的材料没有包含该工具的完整输入、输出 Schema。实现已兼容 `structuredContent`、文本 JSON、直接数组以及常见的 `result`、`variables`、`items`、`results`、`data` 包装，并兼容常见变量 ID 字段；实际部署时仍应验证参数名 `query`、返回字段及分页行为。上游也可能按部署策略要求登录或隐藏私有存储，本适配器不处理这类授权流程。
