# JSON Schema 校验裁决适配器

适配器 ID：`json-schema-enforcer-atom-b87211ca`

## 能力边界

- 只提供一个业务对象类型：`verdict`，即上游一次 JSON Schema 校验返回的完整裁决。
- 这是冷启动可读的对象：校验输入完整编码在地址中，不依赖之前的调用、会话、工具列表或服务端保存的资源 ID。
- 不提供搜索能力，不声明 `engine`。上游没有目录、列表或检索类工具，因此不伪造候选集合。
- 不把注册信息中的 `schema`、`api` 元数据包装成业务对象；材料中没有可读取这些元数据的上游工具。
- 一次读取只做一次上游校验调用，不预取其他对象，不生成子对象链接。

## 业务输入

地址格式：

```
json-schema-enforcer-atom-b87211ca@verdict=<百分号编码的 JSON 对象>
```

编码前的 JSON 对象必须包含：

| 字段 | 类型 | 说明 |
|---|---|---|
| `payload` | 任意 JSON 值，必填 | 被校验的值；可以为 `null`、数字、字符串、数组或对象。判断是否必填看键是否存在，不看值真假。 |
| `schema` | JSON 对象，必填 | 用于校验的 schema；不能是数组或 `null`。 |

编码方式为 `encodeURIComponent(JSON.stringify({payload, schema}))`。解码后必须是合法 JSON，且 `schema` 必须是对象。缺少字段或格式错误返回 `OBJECT_INVALID_REF`。

示例解码后分别为：

- `{"payload":3,"schema":{"type":"integer"}}`，预期得到 `valid: true`。
- `{"payload":"three","schema":{"type":"integer"}}`，预期得到 `valid: false`，并带一条 `type` 违规。第二例仍然是正常的裁决对象，不是工具错误。

## 业务输出

`resolve` 返回：

```js
{ type: 'verdict', data: <上游裁决对象> }
```

`data` 保留上游裁决字段，不重新命名、不补造字段：

| 字段 | 类型 | 说明 |
|---|---|---|
| `valid` | boolean | 仅在 `violations` 为空时为 `true`。 |
| `violations` | array | 每项包含 `path`、`rule`、`expected`、`found`，全部为字符串。 |
| `checks_performed` | integer | 已执行的检查数。 |
| `unsupported_keywords` | string 数组 | schema 中不在支持子集内的关键字，按键名排序。 |
| `summary` | string | 一行摘要。 |
| `stamp` | string，可选 | 上游如返回则原样保留。 |

响应缺少上述必需字段、字段类型不符，或 `content` 文本不是合法 JSON 时，返回 `OBJECT_INVALID_RESPONSE`。上游工具错误或传输错误返回 `OBJECT_UPSTREAM_ERROR`。上游显现为 401、403、缺少或无效网关密钥、缺少该原子 scope 的错误映射为 `OBJECT_AUTH_REQUIRED`。

## 上游工具与转换

- 绑定源：`json_schema_enforcer_atom`，在 `gateway.yaml` 中绑定唯一原生工具 `json_schema_enforcer`。
- 调用方式：`ctx.mcp.call('json_schema_enforcer_atom', { payload, schema })`。
- 参数转换：适配器只负责地址校验、百分号解码、JSON 解析和字段检查；上游工具参数就是包含 `payload` 与 `schema` 的对象本身，与 REST 请求体形状一致。
- 结果转换：优先读取 MCP 的 `structuredContent`；没有该对象时，从 `content` 中第一个 `type: "text"` 项解析 JSON。随后校验裁决对象结构并原样返回。
- 错误转换：先读取 `isError` 的工具错误，再映射认证类错误与其他上游错误；不把错误文本或空结果伪装成裁决对象。

## 部署

将本目录的 `index.mjs` 部署为 V2 扩展入口，并将 `gateway.yaml` 片段合并到网关配置。网关必须存在源 `json_schema_enforcer_atom`，且扩展 `json-schema-enforcer-atom-b87211ca` 的 `mcp_sources` 指向该源。

## 凭据要求

上游是远程 Streamable HTTP MCP，所有调用都需要网关密钥，不能无凭据读取：

1. 在 `https://atoms.pipavia.com` 注册并完成登录链接流程。
2. 为 `json-schema-enforcer` 原子签发密钥，使密钥带有 `json_schema_enforcer` scope。
3. 把完整的 Authorization 请求头值放入环境变量 `ATOMS_AUTHORIZATION`，格式为 `Bearer <密钥>`。不要把密钥写入仓库或 `gateway.yaml`。
4. 无密钥、无效密钥或缺少本原子 scope 的密钥会失败，适配器将其映射为 `OBJECT_AUTH_REQUIRED`。

`gateway.yaml` 中只使用 `env:ATOMS_AUTHORIZATION` 占位，不含实际凭据。

## 未实测情况

- 本适配器依据仓库中的服务文档、MCP 注册信息、网关调用路径和工具说明实现；未在本次编写环境中携带有效密钥调用线上 MCP，因此线上 `structuredContent` 的实际外层形状和错误文本尚未实测。
- 文档记录该原子处于发布候选阶段，并可能受每密钥 60 次/分钟、10,000 次/日的限流影响；适配器未额外实现重试或限流。
- 未验证网关禁用开关下的具体 MCP 错误文本；遇到禁用响应时按通用上游错误处理，不伪造裁决。
- 示例地址用于说明可解析的输入与正常返回结构；能否成功读取仍取决于部署环境是否配置了有效且有该原子 scope 的密钥。
