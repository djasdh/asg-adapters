# USWDS 组件参考适配器（uswds-35c2e601）

## 上游与地址

- 上游项目：`IHIutch/uswds-mcp`（USWDS MCP `0.2.0`），仓库地址 <https://github.com/IHIutch/uswds-mcp>。
- 上游托管地址：`https://uswds-mcp.com/mcp`，传输方式为 Streamable HTTP。
- 本适配器身份为 `uswds-35c2e601`，与上游平台、站点域名分离。

## 部署与凭据

- `gateway.yaml` 直接连接上游托管 MCP，不需要本地 `npx` 启动命令。
- 根据上游文档，托管服务无需账号或 API 密钥；本适配器不配置任何认证头、环境变量或凭据。
- 仅绑定只读查询工具：`list_components`、`get_component_api`、`styling_guide`、`list_examples`、`get_example`。未绑定 `send_feedback` 或 `validate_component`，不上传待校验 HTML，也不提交反馈。

## 对象与地址

| 对象 type | 地址格式 | 数据来源与说明 |
| --- | --- | --- |
| `component` | `uswds-35c2e601@component=<id>` | 并行调用 `get_component_api` 与 `styling_guide`，返回组件 API 参考、官方来源、Sass 设置与未支持项。`links.examples` 指向该组件的示例对象。 |
| `component_examples` | `uswds-35c2e601@component_examples=<id>` | 先调用 `list_examples` 获取该组件动态存在的示例 ID，再逐个调用 `get_example`，返回全部渲染 HTML、源码路径和加载说明。示例 ID 不硬编码，因此每个示例没有单独的 ASG 引用。`links.component` 指回组件参考。 |
| `component_catalog` | `uswds-35c2e601@component_catalog=all` | 调用 `list_components`，以集合对象返回上游当前支持的组件引用，可用于冷启动发现。上游一次返回完整目录，无分页。 |

常见错误：地址格式错误抛出 `OBJECT_INVALID_REF`；上游返回未知组件或未知示例时抛出 `OBJECT_NOT_FOUND`；网络错误、工具异常或无法解析的响应抛出 `UPSTREAM_ERROR`。

## 搜索

搜索入口 `gateway.search:uswds-35c2e601` 实际调用上游 `list_components`，按组件 ID、名称、标题、说明等目录字段进行不区分大小写的分词匹配，结果引用均为可解析的 `component` 地址。搜索只覆盖组件目录元数据，不是 USWDS 文档全文检索。

## 未实测情况

- 本适配器未在当前环境联网实测上游 MCP；实现依据为任务提供的 README、`package.json` 与 `src/server.ts` 节选，以及上游工具的输入 Schema。
- 上游完整组件 ID 列表和示例 ID 列表未包含在证据中。清单示例使用 `accordion`，它来自上游 README 明确提到的 USWDS Accordion 组件；实际部署中若组件 ID 不同，应以 `component_catalog=all` 的返回为准。
- 返回体中的 `reference`、`styling`、示例 HTML 等字段保留上游结构，未对未提供的字段做额外假设。上游若变更工具名、传输地址或响应结构，需要重新验证。
- 本适配器不包含任何实际凭据。
