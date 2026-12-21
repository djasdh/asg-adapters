# Startups Españolas press desk 适配器

## 上游

- 服务：Startups Españolas press desk（`es.startups-espanolas/notas-de-prensa`），版本 1.1.0。
- 代码仓库：https://github.com/martinschenk/startups-espanolas-mcp
- MCP 地址：https://app.startups-espanolas.es/mcp
- 协议：Streamable HTTP，无状态；公开读取，无需凭据。
- 只接入只读工具：`ver_medios` 和 `buscar_notas`。提交新闻稿的 `enviar_nota` 不接入；`estado_nota` 依赖提交后获得的工单号，未发现可公开验证的工单示例，因此未暴露为对象。

## 地址与能力

适配器 ID：`startups-espa-olas-press-desk-3c58e586`。

### `agency`

媒体或发布渠道，来自 `ver_medios`。

```text
startups-espa-olas-press-desk-3c58e586@agency=startups-espanolas.es
```

解析时实时读取 `ver_medios`，按域名、名称或名称标识匹配，返回上游字段并补充 `id`、`name`、`address`、`url`、`topics`、`accepts`、`criteriaUrl`。

### `release`

已经发布的新闻稿，来自 `buscar_notas`。引用格式中的查询词经过 URL 编码，后接竖线和发布 URL：

```text
startups-espa-olas-press-desk-3c58e586@release=<URL编码查询词>|<已发布URL>
```

解析时重新调用 `buscar_notas` 查询，再按发布 URL 精确匹配。因此已知引用可冷启动读取，不依赖之前的搜索结果。也兼容只给发布 URL 的简化引用，此时会以 URL 域名作为查询词尝试。

上面的 manifest 和 README 示例中的 URL 仅用于展示格式，不保证对应现存新闻稿；实际 URL 应以搜索或 `buscar_notas` 返回为准。

### 搜索

搜索入口为 `gateway.search:startups-espa-olas-press-desk-3c58e586`。查询词可以是公司名或网站域名；实现调用 `buscar_notas`，返回单行文本结果，每项包含可解析的 `release` 引用、标题、媒体、日期和标记。上游每次最多返回 20 条，`recallLimit` 可进一步限制数量。

## 部署

使用网关远端 MCP 源，无需本地 npm 包或 stdio 进程：

```yaml
transport:
  type: http
  url: "https://app.startups-espanolas.es/mcp"
```

`gateway.yaml` 已为每个只读上游工具分别绑定实例，并放入该适配器的 `mcp_sources`。

## 凭据要求

不需要 API Key、Cookie 或登录。上游公开读取。本适配器不调用任何写操作，也不处理支付或凭据。

## 未实测情况

- 未在真实端点执行联调；当前实现依据任务提供的 README 与工具说明编写。
- 材料未附 `ver_medios` 和 `buscar_notas` 的完整 JSON Schema。`buscar_notas` 按“公司名/网站域名”语义尝试 `empresa` 和 `dominio` 参数；若实际参数名不同，需要按真实 Schema 调整。
- 响应字段按常见西语/英语别名兼容解析，并以 `structuredContent` 或文本 JSON 为准；若上游返回纯自然语言文本而非结构化列表，本适配器会报格式无法识别。
- `release` 的冷启动解析依赖“用同一查询词或 URL 域名重新调用 `buscar_notas` 能找到该 URL”。若上游搜索覆盖范围不足，已存在的发布 URL 也可能定位失败。
