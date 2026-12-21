# google-patents-prior-art-claims-0eab23f5

Google Patents 与现有技术权利要求的单源只读适配器。

## 上游

- 注册表标识：`dev.rilafish/google-patents-prior-art-mcp`
- 名称：Google Patents & Prior-Art Claims MCP
- 仓库：<https://github.com/RilaFish/google-patents-prior-art-mcp>
- 注册表记录版本：`1.0.1`（材料中的 `package.json` 版本为 `1.0.0`）
- 托管地址：<https://mcp.apify.com/?tools=rilafish/google-patents-prior-art-mcp>
- 传输：Streamable HTTP
- 已知原生工具：`search_google_patents`、`lookup_patents_by_number`

适配器只通过 `ctx.mcp.call` 访问上述两个工具，不调用任何写操作。

## 地址与对象

专利对象地址：

```text
google-patents-prior-art-claims-0eab23f5@patent=<公开号>
```

示例：

```text
google-patents-prior-art-claims-0eab23f5@patent=US11234567B2
google-patents-prior-art-claims-0eab23f5@patent=EP3800547A1
google-patents-prior-art-claims-0eab23f5@patent=WO2019046583A1
google-patents-prior-art-claims-0eab23f5@patent=US20220229400A1
```

公开号会去除空格、逗号和连字符并转为大写后再查询；必须符合“两位国别字母 + 至少四位数字 + 一位种类字母 + 可选一位数字”的公开号格式。已知公开号可直接 `resolve`，不需要先搜索。

只声明 `patent` 对象。专利记录中的引证、法律状态、权利要求和 PDF 链接随专利记录一并返回；材料没有给出可按引证或 PDF 独立读取的原生工具，因此不声明 `citation`、`pdf` 对象，也不生成不可解析的链接。

## 搜索

提供搜索入口 `gateway.search:google-patents-prior-art-claims-0eab23f5`，仅接收关键词或布尔检索式，调用 `search_google_patents`。返回的每条结果是可再次解析的 `patent` 引用和单行摘要（公开号、标题、受让人、摘要中实际存在的字段）。`recallLimit` 在适配器本地截断结果，最多返回 50 条，默认 10 条；不会向本次上游搜索传递未在材料中确认的筛选参数。

## 部署与凭据

使用 `gateway.yaml` 中的远端 MCP 配置，不需要本地安装或 npm 包。搜索与精确读取分别绑定一个上游工具实例，均标记为 `adapter_only`，由本适配器调用。

上游要求 Apify API Token：

```text
Authorization: Bearer <APIFY_TOKEN>
```

网关片段用 `env:APIFY_AUTH_HEADER` 占位整个请求头值，因此部署时设置环境变量 `APIFY_AUTH_HEADER` 为 `Bearer <有效的 Apify API Token>`。本文件不包含真实凭据。未提供或无效凭据时，工具调用可能失败；适配器会尽量将可识别的鉴权、额度或订阅错误标记为 `OBJECT_AUTH_REQUIRED`，搜索则返回 `kind: "auth"`。

上游 README 说明按成功交付的专利计费，零结果、重复公开号和已跳过记录不计费；实际价格、额度和访问权限以 Apify 账户及上游当前页面为准。

## 未实测与假设

- 未使用真实 Apify 凭据进行在线调用，以下行为均未经实测。
- 精确读取使用 `{"patentNumbers":["<公开号>"]}` 调用 `lookup_patents_by_number`；参数名依据工具名称和上游 README 的 `--patents` 直接编号查询说明推断，材料未包含工具输入 Schema。
- 搜索仅向 `search_google_patents` 发送 `{"query":"<检索式>"}`；未确认的国别、法律状态、分类、受让人、排序和数量参数未透传。
- 响应解析兼容 `structuredContent`、文本中的 JSON、顶层数组以及 `patents`、`results`、`items`、`data` 包装；专利公开号优先读取 `patentNumber`、`publicationNumber` 等字段，再回退扫描记录中的字符串值。
- 未找到记录时返回 `OBJECT_NOT_FOUND`；上游工具错误仅在消息明显涉及鉴权时映射为 `OBJECT_AUTH_REQUIRED`，其他工具错误保持为上游错误，不冒充业务对象。若上游实际以工具错误表达“未找到”，当前实现会返回上游错误而非 `OBJECT_NOT_FOUND`。
- 上游返回的权利要求、CPC、引证和 PDF 字段名及嵌套结构以真实响应为准；适配器原样保留专利记录，不做字段改写。
