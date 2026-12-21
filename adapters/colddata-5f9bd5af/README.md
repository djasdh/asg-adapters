# ColdData 适配器（colddata-5f9bd5af）

## 上游与地址

- 上游：ColdData Hosted MCP Server，仓库 `ColdStack-dev/colddata-mcp`，固定修订 `7cf349a737db14f64c27c2f5b3ed3b46d43b8f48`。
- MCP 地址：`https://data.coldstack.dev/mcp`，Streamable HTTP，只读。
- 协议版本：`2025-06-18`。
- 凭据要求：当前公开托管端点无需登录或凭据，`gateway.yaml` 未配置认证头。
- 说明页：`https://data.coldstack.dev/llms.txt`。

## 可用对象

- `colddata-5f9bd5af@dataset=<code>`：调用上游 `preview_dataset`，返回指定数据集的公开预览与元数据。`<code>` 限定为上游文档列出的 13 个代码：`pricing`、`llm`、`scraping`、`database`、`banks`、`jobs`、`leasing`、`models`、`global`、`training`、`awards`、`radar`、`eval`。
- `colddata-5f9bd5af@datasets=all`：(`collection`) 调用 `list_datasets`，返回指向 13 个 `dataset` 的引用记录。
- 搜索：`gateway.search:colddata-5f9bd5af`，实际调用 `list_datasets`，按数据集代码及上游返回的标题、名称、说明等文本过滤，结果引用均可直接 `resolve`。

## 实现范围

- 仅使用 `list_datasets` 与 `preview_dataset` 两个只读工具；比较工具（邮件、LLM、抓取、数据库成本计算）未被适配，因为提供的材料没有给出这些工具完整的入参 Schema，无法保证参数准确。
- 不处理付费 CSV/JSONL 下载或 Stripe 结账链接对应的购买流程。
- 上游错误会被转换为适配器错误（`OBJECT_INVALID_REF`、`OBJECT_UPSTREAM_ERROR`），搜索错误以 `{ok:false, error:{kind:"api"}}` 返回。
- 对象的 `data` 保留上游 `structuredContent`，或解析文本内容中的 JSON；文本型预览以字符串保留。`links.catalog` 仅表示与数据集目录的业务关联，不依赖之前的调用。

## 部署

将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 一并交付给 ASG 网关。`gateway.yaml` 为两个原生工具分别绑定独立实例，均标记 `adapter_only: true`，因此模型不会直接看到未受适配器约束的上游工具。

## 未实测情况

- 本文件交付时未对线上端点进行真实调用测试。
- 13 个数据集代码和无认证要求来自上游 README；`preview_dataset` 的入参按文档中的“dataset code”使用 `{ "code": "<code>" }`。
- `list_datasets` 的具体响应字段未随材料提供；目录条目优先从响应对象中提取 `title`、`name`、`description`、`summary`、行数及价格字段用于展示。若实际字段命名不同，目录仍返回文档保证的 13 个合法引用，但条目展示可能退化为仅显示代码。
- 如上游未来变更认证要求，应在网关的源配置中增加 `env:NAME` 形式的请求头并在部署环境注入对应密钥；不要在仓库中写入实际凭据。
