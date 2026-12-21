# StructMint 自动化运行记录适配器

## 上游

- 适配器 ID：`structmint-automation-fonts-sitemap-cae3cf35`
- 上游 MCP：StructMint Automation MCP（Fonts、Sitemap、CWV、PDF、OCR、Audio、Media、Sheets），注册表版本 `1.4.0`
- 仓库：`stqnbapxao-source/structmint-b2b-automation-kit`
- 远端地址：`https://structmint-mcp.denkiz-aurora-web.workers.dev/mcp`
- 传输方式：Streamable HTTP

## 已实现对象

仅声明 `workflow`，对应一次 Apify/StructMint 运行记录：

```text
structmint-automation-fonts-sitemap-cae3cf35@workflow=<runId>
```

`runId` 必须是 6 至 64 位字母、数字、下划线或连字符。调用链只有一步：`structmint_read_run`，参数为 `{ "runId": "<runId>" }`。适配器把 `structuredContent`（或文本内容中的 JSON 对象）作为 `workflow` 数据返回，并保留上游字段。

## 未实现的能力

- PDF、OCR、音频转写、工作表去重、字体、Sitemap、CWV 等 Actor 启动工具均为计费写操作，上游标记 `readOnlyHint: false`，本适配器不调用。
- `structmint_catalog_preview` 是无状态 CSV 匹配键预览计算，不是有独立地址的持久业务对象，因此不建模。
- 没有可查证的独立读取接口用于按 PDF、音频、工作表或表格 ID 获取结果，故不声明 `pdf`、`audio`、`sheet`、`table` 对象，避免伪造地址或把任务提交当作数据读取。
- 上游未提供可用的全文搜索契约，故不实现搜索。

## 部署

将 `gateway.yaml` 片段合并到网关配置即可。`structmint_read_run` 是唯一原生工具绑定，通过远端 HTTP MCP 调用，超时设为 180 秒。

凭据通过环境变量提供：

```text
APIFY_TOKEN=<Apify API token>
```

`gateway.yaml` 只使用 `env:APIFY_TOKEN` 占位，不包含实际凭据。上游文档说明 `structmint_read_run` 是只读工具，但未说明它可以匿名读取私有运行，因此按需要 Apify 凭据处理；若网关不会自动添加 `Bearer ` 前缀，应确保注入的 `Authorization` 值符合上游要求。

## 未实测说明

本适配器未在真实网络上执行验证。材料没有给出 `structmint_read_run` 的完整输入和输出 Schema；实现依据工具名称与说明，使用 `runId` 作为入参并透传对象型结果。部署前应使用真实运行 ID 验证参数名、凭据格式、运行不存在时的报错文本，以及输出是否确实包含所需状态、输出和数据集字段。示例中的运行 ID 仅展示格式，不代表真实存在的运行。
