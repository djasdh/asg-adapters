# Debitura 跨境债务催收适配器

## 上游服务

- 上游 MCP：Debitura — Cross-Border Debt Collection（`com.debitura/mcp-server`，版本 1.2.0）。
- 上游地址：`https://mcp.debitura.com/mcp`，传输方式为 Streamable HTTP。
- 上游仓库：`https://github.com/debitura/Debitura.MCP`，适配依据的修订为 `f6c6a7b35be0ac73cc3bebc63dc0b55490673cb8`。
- 业务能力：查询国家/地区催收覆盖、收费区间，查看和管理跨境 B2B 债务催收案件、任务、报价及付款等。

## 已实现对象

### `coverage`

- 地址格式：`debitura-cross-border-debt-collectio-d0371f2d@coverage=US`。
- 国家代码使用两位 ISO 3166-1 alpha-2 代码，大小写均可，适配器统一转为大写后调用上游。
- 调用链：解析地址 → 调用上游工具 `check_coverage` → 读取 `structuredContent`，若缺失则解析文本内容中的 JSON → 校验其为对象后返回。
- 这是上游明确标注为“无需登录”的公开工具，不需要 API Key 或 OAuth。上游是否覆盖某个国家属于公开动态数据。

## 未实现对象及原因

任务给出的对象标签为 `music-track`、`price`、`task`，但上游证据与音乐曲目无关。节选只给出了工具名称和用途说明，没有提供 `list_cases`、`get_case`、`list_tasks`、`get_task` 等工具的输入参数名、分页字段或响应 Schema，因此没有猜测或伪造案件、任务对象及其引用，也没有实现搜索。

## 部署与配置

- `gateway.yaml` 将原生工具 `check_coverage` 单独绑定为 `debitura_check_coverage`，通过远端 HTTP 传输访问官方地址。
- 该工具无需凭据，因此未配置认证请求头。
- 若网关访问远端 MCP 需要额外网络策略或出口代理，请在部署环境配置。

## 凭据要求

- `coverage` 对象无需凭据。
- 上游账户类工具需要 Debitura API Key（`XApiKey` 请求头，或 `Authorization: Bearer <key>`），或在支持 OAuth 的客户端中登录 Debitura 授权；本次未绑定任何账户类工具，也没有写入任何实际凭据。

## 未实测情况

- 本次交付基于固定任务描述、仓库 README、`package.json` 和源码节选静态编写，未对 `https://mcp.debitura.com/mcp` 发起实际调用。
- 未实测 `check_coverage` 的完整输入 Schema 和返回字段；实现依据节选中的 `country` 参数使用方式，以及其“返回结构化结果”的 MCP 工具约定。
- 若上游实际响应为非对象结构，或将覆盖信息包装在其他字段中，需要按真实响应调整适配器。
- 账户类工具（案件、任务、消息、报价等）未绑定、未验证，也未进行任何写操作测试。
