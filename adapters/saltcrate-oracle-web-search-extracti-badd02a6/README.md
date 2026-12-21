# SaltCrate Oracle CVE 检索适配器

本适配器封装 SaltCrate Oracle 的远程 MCP 工具 `search`，用于从公开网页检索结果中定位 CVE，并提供可独立寻址的 `vulnerability` 对象与搜索入口。适配器只调用只读工具 `search`，不调用 `extract`、`monitor` 或其他写操作。

## 上游

- 服务：SaltCrate Oracle
- MCP 地址：`https://oracle.saltcrate.com/mcp`
- 传输方式：Streamable HTTP
- 包名：`com.saltcrate/oracle`
- 上游版本：`1.2.2`
- 仓库：`https://github.com/saltcrate/saltcrate-oracle`

## 对象与能力

### `vulnerability`

引用格式：

```text
saltcrate-oracle-web-search-extracti-badd02a6@vulnerability=CVE-2024-3094
```

解析时，适配器使用 CVE 编号调用上游 `search`，只保留标题、URL 或摘要中实际出现该 CVE 编号的结果，并返回：

- `id`：规范化后的 CVE 编号
- `query`：传给上游的查询词
- `results`：网页标题、URL、摘要数组

该对象表示“某 CVE 的公开网页检索证据”，不是 OSV.dev 结构化漏洞公告，也不包含受影响版本、修复版本等字段。若需要此类结构化数据，应另行接入 `check_deps`，但本次材料未提供该工具的参数与响应 Schema，因此未实现。

### 搜索入口

- 搜索 ID：`gateway.search:saltcrate-oracle-web-search-extracti-badd02a6`
- 提供 `search` 能力。
- 搜索只返回能识别出 CVE 编号的结果，生成 `vulnerability` 引用。
- 查询本身是 CVE 编号时，结果会归入该 CVE；普通关键词查询则从标题、摘要或 URL 中提取 CVE 编号。

## 凭据与配额

- 上游 README 说明：免费额度为每 IP 100 次调用，不需要 `Authorization`、账号、钱包或 API Key。
- 本适配器未配置任何凭据，因此只使用免费额度可覆盖的 `search` 调用。
- 超出免费额度后，上游可能返回 Payment Required 错误；`extract`、`monitor` 等工具超出免费额度时需要付费。本适配器不会自动付款，也不会读取或保存钱包、银行卡或 API Key。
- 如上游策略变化导致 `search` 需要鉴权，当前配置会失败并返回上游错误，不会伪造数据。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 部署到 ASG 扩展目录。
2. 网关需要能够访问 `https://oracle.saltcrate.com/mcp`。
3. `index.mjs` 为单文件 ESM，无额外依赖，无需构建。
4. 网关片段将远端 HTTP MCP 源 `saltcrate_oracle_search` 绑定到上游工具 `search`，并仅供该扩展使用。

## 未实测与已知限制

- 本次交付未实际连接上游端点，未执行真实搜索，也未验证免费额度、网络可达性和支付提示行为。
- 上游 README 和注册信息没有给出 `search` 的完整响应 Schema；实现仅依据文档描述的三个字段 `title`、`url`、`snippet` 做容错解析，并在 `structuredContent` 或文本 JSON 中寻找结果数组。
- 如果真实响应使用不同字段名、纯文本格式或结果位于其他结构，解析可能失败并返回 `OBJECT_INVALID_RESPONSE` 或空结果，不应视为已实测可用。
- 搜索结果是公开网页摘要，可能包含过期、重复或非官方来源；适配器不对漏洞严重性、真实性或修复建议作判断。
- 示例 `CVE-2024-3094` 是公开 CVE 编号，仅用于说明引用格式，不代表本次交付已验证其检索结果。
