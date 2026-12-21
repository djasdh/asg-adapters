# Em miúdos: ITCMD e custas (Brasil) ASG 适配器

适配器 ID：`em-mi-dos-itcmd-e-custas-brasil-7f4c2608`

## 上游

- Registry 名称：`br.com.emmiudos/itcmd-custas`
- 上游仓库：<https://github.com/emmiudos/mcp-itcmd-custas>
- 上游文档：<https://api.emmiudos.com.br/docs>
- 远端 MCP 地址：`https://api.emmiudos.com.br/mcp`
- 传输方式：Streamable HTTP
- 内容范围：巴西 18 个州的 ITCMD 税率与计算、9 个州法院的初审诉讼费、SP/MG/RJ 三州的庭外遗产清点总成本。

适配器只调用上游公开的只读计算工具，不调用任何写操作。上游回答中的 `fonte` 是已核对的法律来源，`limites` 说明计算不覆盖的事项，`cobre` 表示该州或法院是否有已核对数据。

## 对象与地址

本适配器没有全文搜索能力，不提供 `search`。所有对象均按地址冷启动读取，不依赖先前的搜索、工具列表或会话。

### `answer`

格式：`em-mi-dos-itcmd-e-custas-brasil-7f4c2608@answer=<操作>?<参数>`

| 操作 | 参数 | 对应上游工具 | 说明 |
| --- | --- | --- | --- |
| `cobertura` | 无 | `cobertura` | 查看已覆盖的州、法院及法院接受的费用项目 |
| `aliquota` | `uf` | `aliquotas_itcmd` | 某州 ITCMD 税率表 |
| `itcmd` | `uf`、`tipo`、`valor` | `calcular_itcmd` | 计算 ITCMD；`tipo` 为 `causa_mortis` 或 `doacao`，`valor` 为数字 |
| `custas` | `tribunal`、`item`，以及 `valor` 或 `inestimavel=true` 二选一 | `calcular_custas` | 计算某州法院初审诉讼费；`item` 使用 `cobertura` 返回的费用项目名称 |
| `inventario` | `uf`、`valor`，可选 `venal` | `custo_inventario` | 计算 SP、MG 或 RJ 的庭外遗产清点总成本 |

`uf` 为两位州缩写，`tribunal` 为 `TJ` 加两位州缩写，例如 `TJSP`。参数会先经过格式校验，再传递给上游；上游仍会判断该州、法院或项目是否在覆盖范围内。

已根据上游文档示例确认的地址：

- `em-mi-dos-itcmd-e-custas-brasil-7f4c2608@answer=itcmd?uf=SP&tipo=causa_mortis&valor=500000`
- `em-mi-dos-itcmd-e-custas-brasil-7f4c2608@answer=aliquota?uf=SP`
- `em-mi-dos-itcmd-e-custas-brasil-7f4c2608@answer=cobertura`

`inventario` 的可选 `bens` 参数未实现，因为材料未给出其结构；`custas` 的 `inestimavel` 仅接受字面值 `true`。这不是对上游全部可选参数的完整封装。

### `law` 与 `article`

格式分别为：

- `em-mi-dos-itcmd-e-custas-brasil-7f4c2608@law=<与 answer 相同的操作和参数>`
- `em-mi-dos-itcmd-e-custas-brasil-7f4c2608@article=<与 answer 相同的操作和参数>`

上游没有独立的“按法律读取”或“按条款读取”工具，因此这两个对象是对同一计算回答中 `fonte` 元数据的稳定投影：`law` 提供法律名称、官方链接和核对日期，`article` 另行提供被引用的条款。它们不是法律或条款全文，不能替代官方原文。可用的 `answer` 若包含 `fonte.lei` 或 `fonte.artigo`，会通过顶层 `links` 关联到对应的 `law`、`article` 地址；没有相关字段时不会生成链接。

示例：

- `em-mi-dos-itcmd-e-custas-brasil-7f4c2608@law=itcmd?uf=SP&tipo=causa_mortis&valor=500000`
- `em-mi-dos-itcmd-e-custas-brasil-7f4c2608@article=itcmd?uf=SP&tipo=causa_mortis&valor=500000`

## 部署

`gateway.yaml` 直接使用上游托管的 Streamable HTTP 端点，为五个原生工具各绑定一个独立 MCP 源实例，并全部挂到适配器扩展下。不需要本地 `npx` 进程，也不需要额外请求头。

`index.mjs` 只通过 `ctx.mcp.call` 访问上述网关源，负责地址解析、参数校验、响应解析以及 `law`、`article` 的来源投影。对象地址由实现生成并可再次解析。

## 凭据要求

上游公开端点无需注册、API Key、Cookie 或会话，因此当前网关配置不设置鉴权头，也不需要环境变量占位。若上游未来改为需要鉴权，应在上游端配置中以 `env:NAME` 形式引用密钥，而不是在仓库中保存实际凭据；当前材料没有表明存在这种要求。

上游 stdio 转发器在限流错误中提到免费额度约为每分钟 30 次、每天 1,000 次；大量读取时需自行控制调用频率。

## 未实测情况

本适配器未在本次编写过程中对线上端点发起实际调用，行为依据上游 README、公开工具说明和其中给出的生产响应摘录实现。除文档明确展示的 SP ITCMD 计算、SP 税率查询和覆盖查询外，其他操作的具体响应字段、可选参数边界和错误形态未逐一实测。

尤其需要注意：

- `law`、`article` 的可用性取决于上游回答是否包含相应的 `fonte` 字段；字段缺失时返回 `OBJECT_NOT_FOUND`。
- 上游回答是计算信息而非法律意见；适配器不改写 `limites`，也不补充上游未返回的估算值。
- 上游标记 `cobre: false` 属于正常业务数据，不是适配器错误。
- 未实现搜索、批量查询、法律全文读取或任何写操作。
