# geoseo-46413571

## 上游与身份

- 适配器 ID：`geoseo-46413571`
- 上游项目：`Rachit8484/geoseo-mcp`
- 上游 MCP 名称：`io.github.Rachit8484/geoseo-mcp`
- 固定版本：`geoseo-mcp==0.4.0`（PyPI）
- 平台/适配器身份与上游项目身份分开；本目录只实现适配层。

## 地址与对象

- 页面审计：`geoseo-46413571@page=<encodeURIComponent(URL)>`
  - 示例：`geoseo-46413571@page=https%3A%2F%2Fexample.com`
  - 调用上游 `audit_page`，参数为 `url`。上游文档说明页面审计属于无需 API Key 的能力。
- LLM 引用报告：`geoseo-46413571@citation=<小写域名>?q=<encodeURIComponent(问题)>`
  - 示例：`geoseo-46413571@citation=acme.com?q=best%20CRM%20for%20startups`
  - 调用上游 `multi_llm_citation_check`，参数为 `questions: [问题]` 与 `target_domain: 域名`；采样次数使用上游默认值。

对象数据优先采用上游的 `structuredContent`，其次解析文本中的 JSON；若上游仅返回文本报告，则保存为 `{ "report": "..." }`。上游工具错误不会被包装成对象。

## 部署与启动

- 运行环境需要可执行 `uvx` 与 Python 3.11+。
- 网关为每个原生工具绑定独立实例，均以 stdio 启动：
  `uvx --from geoseo-mcp==0.4.0 geoseo-mcp`
- 运行 `audit_page` 需要能访问目标网页及上游运行所需网络。
- 只读适配：仅调用 `audit_page` 与 `multi_llm_citation_check`，不调用提交、写入或修改类工具。

## 凭据要求

- 页面审计：不需要凭据。
- 引用报告：需要至少配置一个上游支持的模型 API Key，具体环境变量以 geoseo-mcp 0.4.0 文档为准，例如：
  - `GEOSEO_OPENAI_API_KEY`
  - `GEOSEO_ANTHROPIC_API_KEY`
  - `GEOSEO_GEMINI_API_KEY`
  - `GEOSEO_PERPLEXITY_API_KEY`
  - `GEOSEO_XAI_API_KEY`
  - `GEOSEO_BRAVE_API_KEY`
- 未配置所选引擎的凭据时，上游返回的错误会映射为 `OBJECT_AUTH_REQUIRED`。
- 本文件不包含任何实际凭据；请通过部署环境的密钥管理注入。

## 能力边界与未实测情况

- 不提供搜索能力：上游文档未给出可映射为通用查询的搜索接口及稳定结果结构。
- 未实现 `model`、`shipment`、`answer` 对象：任务材料中没有可查证的独立上游工具、参数或结果 Schema，避免猜测接口。
- 引用报告是上游按问题与目标域名返回的聚合结果，不包含可单独寻址的逐条回答 ID。
- 未连接真实网关和真实上游进行端到端实测；页面审计的无凭据性质、工具名及调用参数依据上述 README 与包元数据，引用工具的返回结构和各引擎实际可用性需在部署时验证。
- `audit_page` 未启用 JavaScript 渲染；需要渲染的页面取决于上游默认行为与运行环境，适配器未额外安装 Playwright。
