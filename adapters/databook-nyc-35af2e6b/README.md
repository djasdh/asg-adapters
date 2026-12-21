# Databook NYC 只读适配器

- 适配器 ID：`databook-nyc-35af2e6b`
- 上游：Databook NYC（`nyc.databook/databook`），仓库 `sarapis/databook`
- 上游 MCP 地址：`https://api.databook.nyc/mcp`
- 协议：MCP Streamable HTTP
- 部署方式：网关直接通过 HTTPS 访问远端 MCP，不需要安装或启动本地进程。
- 权限：只读；未调用任何写入、提交、反馈或审核类工具。

## 可寻址对象

| 对象 | 地址格式 | 说明 |
| --- | --- | --- |
| `contract` | `databook-nyc-35af2e6b@contract=<合同ID>` | 读取纽约市政府合同记录 |
| `law` | `databook-nyc-35af2e6b@law=<法律ID>` | 读取纽约市议会法律记录 |
| `project` | `databook-nyc-35af2e6b@project=<项目ID>` | 读取纽约市资本项目记录 |

地址中的 ID 允许字母、数字以及 `.`、`_`、`:`、`-`，最大长度 200。示例 `contract=1`、`law=1`、`project=1` 仅展示地址格式，不保证对应上游真实记录。对象返回上游实际记录；未添加未经证实的关联 `links`，也未把搜索结果或错误包装成业务对象。

## 凭据要求

上游清单说明：普通读取工具无需认证；个人 Bearer Key 用于提高速率限制，并用于三个提交答复或审核类工具。本适配器不调用这三类工具，因此 `gateway.yaml` 未配置 `Authorization` 请求头，也未写入任何实际凭据。

若上游后续改为必须认证，或部署环境需要更高配额，可在对应 `transport` 中增加：

```yaml
headers:
  Authorization: "env:DATABOOK_API_KEY"
```

该占位符只引用环境变量，不包含密钥值。真正增加认证前应重新核对上游要求。

## 网关与调用链

`gateway.yaml` 为三个读取动作分别绑定独立 MCP 源：

- `databook_nyc_get_contract` → `get_contract`，传入 `contract_id`
- `databook_nyc_get_law` → `get_law`，传入 `law_id`
- `databook_nyc_get_project` → `get_capital_project`，传入 `project_id`

`index.mjs` 只通过 `ctx.mcp.call` 访问上游。它兼容结构化响应和文本 JSON 响应，会校验返回值必须为对象记录，并把上游未找到、认证失败和其他错误分别映射为 `OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`、`UPSTREAM_ERROR`。未知或格式错误的地址返回 `OBJECT_INVALID_REF`。

## 搜索能力

未提供 `search` 引擎。所给节选没有列出搜索工具的完整输入参数、分页方式和返回字段，无法在不猜测接口的情况下实现可验证的查询能力，因此本适配器仅提供按 ID 直接读取的定位能力。

## 未实测与部署注意事项

本次交付未联网调用上游，未在本机启动网关，也未验证示例 ID 是否对应现存记录。所给材料包含对象名称、服务地址和认证说明，但没有附上游 `tools/list` 的完整 Schema；因此上述读取工具名（`get_contract`、`get_law`、`get_capital_project`）及参数名（`contract_id`、`law_id`、`project_id`）属于按对象和领域命名建立的接口映射，部署前应通过实际 MCP 的 `tools/list` 核对。若上游实际名称或参数不同，只需同步调整 `gateway.yaml` 的 `tool` 和 `index.mjs` 的调用参数键，不应改动对象地址语义。
