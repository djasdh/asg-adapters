# JurimetriaES (JUES) 单源适配器

适配器 ID：`jurimetriaes-jues-22d34f51`。平台身份来自注册表 `com.jurimetriaes/jues`，适配器身份与平台身份分开，所有对象地址均以适配器 ID 开头。

上游是 JurimetriaES 的远端 Streamable HTTP MCP 服务：`https://jurimetriaes.com/mcp`。内容为巴西葡萄牙语，覆盖 Espírito Santo 州法院（TJES）刑事与民事裁判文书、规范文本和法官裁判画像。所有上游工具均为只读。

## 业务输入与输出

### 搜索能力

- 搜索运行时：`gateway.search:jurimetriaes-jues-22d34f51`，导出名称为 `jurimetriaes-jues-22d34f51`。
- 业务输入：`query`，应为葡萄牙语、接近裁判文书 `ementa` 用语的检索描述；可选 `options.ramo` 为 `criminal` 或 `civel`，省略时按上游默认使用 `criminal`；可选 `options.recallLimit` 控制最多返回条数，默认 8，上限 50。
- 业务输出：`{ ok, latencyMs, results }`。每条结果包含：
  - `ref`：可直接交给 `resolve` 的 `citation` 引用；
  - `text`：单行候选摘要，来自上游判例卡片中的标题、案号、法官、庭室、类别、日期、结果、`ementa`、`trecho`、`resumo` 等字段。
- 上游只返回不带可识别 CNJ 案号的条目时，该条目不会生成引用，也不会用伪造 ID 补齐。
- 失败时返回 `{ ok:false, latencyMs, error:{ kind:'api', message } }`，不把错误文本当成候选。

### 对象 `citation`：裁判文书引用

- 业务输入：`processo`（CNJ 案号），可选 `ramo`（`criminal` 或 `civel`）。地址形式如 `jurimetriaes-jues-22d34f51@citation=processo=...&ramo=criminal`。
- 行为：直接按案号冷启动调用 `ler_acordao`，不依赖之前的搜索。
- 输出：`{ type:'citation', data }`，`data` 为上游返回的裁判文书读取结果。
- 错误：格式不合法抛 `OBJECT_INVALID_REF`；上游未找到抛 `OBJECT_NOT_FOUND`；登录、账户或计划权限问题抛 `OBJECT_AUTH_REQUIRED`；其他上游问题抛 `UPSTREAM_ERROR`。

### 对象 `law`：法律、súmula、tema

- 业务输入：`tipo`（如 `lei`、`sumula`、`tema`）、`numero`，可选 `orgao`（如 `STF`、`STJ`）。
- 行为：先用 `tipo`、`numero`、`orgao` 组装精确检索词调用 `buscar_normas`，对返回条目做编号边界、类型词和机关词的精确筛选；仅当候选唯一时，若条目暴露内部标识，再用该标识调用 `ler_norma` 读取完整规范。
- 输出：`{ type:'law', data }`，为 `ler_norma` 结果；若上游检索结果本身已包含完整规范且未暴露可用的内部标识，则返回该唯一命中条目。
- 无法唯一命中时不擅自取第一项，抛 `OBJECT_NOT_FOUND`。

### 对象 `profile`：法官裁判画像

- 业务输入：`nome`（法官姓名）、`ramo`（`criminal` 或 `civel`，省略时按上游默认传递 `criminal`）、可选 `classe`（案件类别代码）。
- 行为：直接调用 `perfil_desembargador`，由上游按法官、领域和类别计算画像及与所在法庭的比较。
- 输出：`{ type:'profile', data }`，保留上游画像统计结构。
- 与 `citation` 的关联未在材料中定义，因此不生成预取的 `links`。

## 上游工具与必要中间转换

| 私有绑定（`search.sources` 键） | 上游工具 | 用途 | 参数与转换 |
| --- | --- | --- | --- |
| `jues_buscar_jurisprudencia` | `buscar_jurisprudencia` | 判例候选搜索 | 发送 `{ pedido: query, ramo }`；从数组或 `resultados`、`items`、`results`、`acordaos`、`registros` 等包装字段提取条目；识别 CNJ 案号并生成 `citation` 引用，摘要压成单行。 |
| `jues_ler_acordao` | `ler_acordao` | 按案号读取裁判文书 | 发送 `{ numero: processo, ramo? }`，冷启动读取。 |
| `jues_buscar_normas` | `buscar_normas` | 精确查找规范 | 发送 `{ consulta: "<tipo> <numero> <orgao>" }`；本地做规范化、重音折叠和唯一性判断。 |
| `jues_ler_norma` | `ler_norma` | 用内部标识读取规范 | 从唯一命中条目取 `id`、`norma_id`、`codigo` 或 `chave`，发送 `{ id }`。 |
| `jues_perfil_desembargador` | `perfil_desembargador` | 读取法官画像 | 发送 `{ nome, ramo, classe? }`。 |

`ctx.mcp.call` 的第一个参数使用上述私有绑定键，不直接使用上游公开工具名。所有绑定均设置 `adapter_only: true`，不暴露为独立业务能力。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放入扩展包目录。
2. 将 `gateway.yaml` 合并进网关配置，保留 `search.sources` 下的五个私有绑定及 `extensions.jurimetriaes-jues-22d34f51.mcp_sources`。
3. 网关需能访问 `https://jurimetriaes.com/mcp`。
4. 确认 `ctx.mcp.call` 已按网关绑定键完成分发；`index.mjs` 无第三方依赖，运行时为支持 ESM 和 `URLSearchParams` 的 Node.js。

## 凭据与权限要求

- 上游需要 JurimetriaES 账户；插件说明称首次连接由客户端打开登录界面，且不同账户计划会限制可调用的工具。
- 网关片段使用 `Authorization: "env:JUES_AUTHORIZATION"` 占位。部署时通过环境变量 `JUES_AUTHORIZATION` 提供完整的 Authorization 头值；仓库和配置中不保存任何实际凭据。
- 如果目标网关自身支持交互式 OAuth 并管理令牌刷新，应按网关的 OAuth 配置方式处理，不要用静态环境变量覆盖其令牌管理。
- 没有账户、令牌或对应计划权限时，上游读取会失败；适配器会把登录、账户、权限类错误映射为 `OBJECT_AUTH_REQUIRED`。
- 搜索和对象读取均不写回上游，不创建、修改或删除数据。

## 未实测情况与已知限制

- 本次材料没有提供各上游工具的 `inputSchema` 和 `outputSchema`。代码中的参数名（如 `pedido`、`numero`、`consulta`、`id`、`nome`、`classe`）以及响应字段解析，是依据节选中的工具名称、业务语义和 `ramo`、`classe` 等字段线索实现的，尚未连接真实账户做端到端实测；上线前应以实际 `tools/list` 和一次真实调用结果核对并按需调整。
- 未实测远端 OAuth 与网关静态 Authorization 头的兼容性；若服务不接受静态头，需要由网关完成 OAuth 会话。
- 未实测计划权限差异、分页行为、速率限制和上游实际返回的字段命名。
- `citation` 示例中的案号仅用于展示合法 CNJ 地址格式，未验证该案号在 TJES 或 JurimetriaES 中存在；实际使用时应传入真实案号。
- `profile` 示例使用说明文档中出现的法官姓名，并假定类别代码 `15` 对应 Apelação Cível；类别代码表来自上游 `opcoes`，本材料未提供服务端列表，实际部署时应先用真实 `opcoes` 结果核对类别代码。
- `law` 示例使用真实存在的 STJ Súmula 231 作为自然键示例，但上游是否能以该自然键唯一命中并返回内部标识，仍需实测。
- 搜索结果只针对上游返回的判例卡片生成 `citation` 引用；不把卡片中的法官姓名擅自转成 `profile` 引用，也不把 `ementa` 中提到的规范擅自转成 `law` 引用。
- 本次未实现跨对象组合、统计比较、导出或批量分析；这些应由 Agent 在取得单个对象后自行处理。
