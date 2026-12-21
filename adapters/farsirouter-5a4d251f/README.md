# FarsiRouter 模型适配器

- 适配器 ID：`farsirouter-5a4d251f`
- 上游：FarsiRouter MCP，仓库 `farsirouter-ai/farsirouter-mcp`，版本 `1.0.1`
- 上游地址：`https://farsirouter.ir/mcp`
- 传输方式：Streamable HTTP
- 运行方式：由网关直接访问远端 MCP，不需要本地安装 npm 或 PyPI 桥接包

## 提供的对象

### `model`

模型是 FarsiRouter 上可独立寻址的业务对象，引用格式为：

```
farsirouter-5a4d251f@model=claude-sonnet-4.6
```

示例 `claude-sonnet-4.6` 来自上游说明文档。调用 `resolve` 时会直接使用模型 ID 调用 `get_model`，不依赖先前的搜索、工具列表或会话状态。

返回内容为上游 `get_model` 的模型详情，包含实时美元与托曼价格、上下文窗口、能力、调用端点、请求示例及更便宜的替代模型等实际响应字段。

## 搜索

搜索能力 ID 为 `gateway.search:farsirouter-5a4d251f`，调用上游 `search_models`，支持按模型名称、厂商、类型、能力或价格条件搜索。搜索结果中的每一条可解析模型记录都会转换为可再次 `resolve` 的 `model` 引用；无法识别模型 ID 的上游行会被跳过。

## 凭据要求

模型查询和模型搜索无需 FarsiRouter API 密钥，因此网关配置中没有设置 `Authorization` 请求头，也没有使用任何密钥占位符。

上游的 `get_balance` 需要 `FARSIROUTER_API_KEY`，本适配器未暴露余额对象，也未配置或使用任何实际凭据。

## 部署

将 `gateway.yaml` 合并到网关配置，并加载本目录的 `asg-extension.json` 与 `index.mjs`。`gateway.yaml` 为 `get_model` 和 `search_models` 分别绑定了一个远端 MCP 工具实例，并全部列入扩展的 `mcp_sources`。

## 范围说明

- 价格属于模型详情的一部分，没有另造独立价格对象。
- 上游 `search_docs`、`read_doc` 的页面标识和返回结构未在给定材料中给出，因此未提供文档对象，避免生成不可解析的引用。
- 上游 `list_providers`、`estimate_cost` 和需要密钥的 `get_balance` 未在本适配器中暴露。
- 上游限制为单地址每分钟 120 次请求，超限时返回 429；搜索调用会将其作为 API 错误返回。

## 未实测情况

本交付未连接线上 MCP 进行实测。实现依据给定 README 中的工具说明：`get_model` 使用 `model_id` 参数，`search_models` 使用 `query` 参数，并优先读取 `structuredContent`，否则解析文本中的 JSON。若线上工具的实际参数名或结果包装结构与此不同，需要按线上 Schema 调整实现。
