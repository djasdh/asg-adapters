# LUTSUM.AM 亚美尼亚公开数据适配器

- **适配器 ID**：`lutsum-am-armenia-intelligence-874c47a4`
- **上游**：LUTSUM.AM — Armenia Intelligence MCP Server，上游服务版本 `32.0.0`
- **上游地址**：`https://lutsum.am/mcp`
- **传输方式**：Streamable HTTP（远端 MCP）
- **来源修订**：`cebb3fed675b90c9ab6814fb0d8d16597489d8ba`

## 提供的能力

### company 对象

- 地址格式：`lutsum-am-armenia-intelligence-874c47a4@company=<标识>`
- `<标识>` 可为上游文档列出的 8 位 HVHH 税号、`entity_id`、SEO slug 或 `.am` 域名。
- 示例：`lutsum-am-armenia-intelligence-874c47a4@company=02955391`
- 实现调用上游只读工具 `get_company_360`，返回类型为 `company`，数据为上游公司档案对象。
- 示例编号 `02955391` 取自上游项目 README 中 LUTSUM LLC 的税务编号，仅作为地址格式示例，未实测其在工具中能成功解析。

### 搜索

- 搜索入口 ID：`gateway.search:lutsum-am-armenia-intelligence-874c47a4`
- 实现调用上游只读工具 `search_armenia`，参数为 `q` 和 `limit`，其中 `limit` 由 `options.recallLimit` 限制在 1 至 20。
- 上游是全站混合搜索；由于未提供各类型详情工具，搜索结果只保留能确认或可安全推断为公司、且能生成可解析 `company` 引用的条目。其他类型会跳过，因此部分查询可能返回空结果。
- 结果 `text` 为单行标题与摘要拼接，避免换行拆分成多个候选。

## 未实现的对象

任务素材列出了 `event`、`law`、`place`，但节选只给出了 `search_armenia` 与 `get_company_360` 等少量工具信息，没有可查证的事件、法规、地点详情获取接口及响应 Schema。为避免猜测上游接口或生成不可解析的引用，本适配器未声明这些对象。

## 部署

`gateway.yaml` 为两个原生工具分别绑定一个 MCP 实例：

- `lutsum_get_company_360` → 上游工具 `get_company_360`
- `lutsum_search_armenia` → 上游工具 `search_armenia`

两个实例都指向 `https://lutsum.am/mcp`，超时设为 `30000` 毫秒，并标记为 `adapter_only: true`，由适配器内部调用，不直接暴露给最终用户。

## 凭据要求

上游公开只读访问不需要凭据，因此配置中未设置任何认证头，也不依赖 API Key、OAuth 或其他密钥。上游文档提到可选 `X-Lutsum-API-Key` 用于更高 B2B 频率限制，本适配器未配置该可选头。配置中不包含任何实际凭据。

## 未实测情况

- 本次交付仅依据给定节选文档与上游公开 server card 编写，未实际联网调用上游工具。
- `get_company_360` 的成功响应结构未在节选中给出；代码按常见 MCP 返回形式解析 `structuredContent` 或 JSON 文本，并校验顶层为对象。若上游把业务数据包装在额外字段中，需要根据真实响应调整。
- `search_armenia` 的响应结构未在节选中给出；代码会从 `results`、`items`、`hits`、`rows`、`data`、`companies` 等常见字段中提取数组，再做保守的公司映射。真实字段名若不同，搜索可能返回空结果。
- 未验证示例编号、slug 或域名在 `get_company_360` 中的实际可读性。
- 仅使用只读工具，不调用任何写操作。
