# Firmkit 单源适配器（firmkit-c0f012bc）

## 概述

- 适配器 ID：`firmkit-c0f012bc`
- 上游 MCP：`https://firmkit.cc/mcp`（Streamable HTTP）
- 上游来源：`janwilmake/openpolsia`，revision `319c42ab10780ca734ed82f6d764fcbd061304b1`
- 本包只暴露只读业务能力：按公司引用读取公司，以及按查询搜索创始人可访问的公司。
- 只通过 `ctx.mcp.call` 访问私有绑定：`whoami` 与 `listCompanies`。

## 文件

- `asg-extension.json`：V2 manifest，声明 `company` 对象与一个搜索入口。
- `index.mjs`：ESM 实现，无外部依赖。
- `gateway.yaml`：两个私有 MCP 工具绑定，以及 `firmkit-c0f012bc` 扩展的 `mcp_sources`。

## 部署

1. 将本目录作为扩展包部署到 ASG 网关。
2. 合并或加载 `gateway.yaml` 中的 `search.sources` 与 `extensions.firmkit-c0f012bc` 配置。
3. 网关按 manifest 的 `entry` 加载 `index.mjs`。
4. 上游使用 HTTP 传输，本包不启动本地进程。

## 凭据要求

Firmkit 的 MCP 接口需要创始人账号的 OAuth 授权 Bearer 令牌，未匿名开放公司数据。

- 网关配置中的请求头使用 `Authorization: "env:FIRMKIT_MCP_AUTHORIZATION"`。
- 部署时设置环境变量 `FIRMKIT_MCP_AUTHORIZATION`，其值必须是完整的 HTTP 请求头值，例如 `Bearer <Firmkit OAuth access token>`。
- 令牌必须对创始人当前访问的公司有效；公司不存在、无权限或令牌失效时，上游会拒绝请求。
- 本包不包含任何实际凭据、令牌或密钥。

## 搜索能力

- 入口 ID：`gateway.search:firmkit-c0f012bc`
- 导出运行时：`engine.group = "gateway.search"`，`engine.name = "firmkit-c0f012bc"`，`engine.id = "gateway.search:firmkit-c0f012bc"`。
- 业务输入：
  - `query`：必填搜索词，按空白拆分后对公司名称、标题、slug、id、域名、网站、描述做不区分大小写的包含匹配。
  - `options.recallLimit`：可选召回数量；缺省为 10，最大为 50。
- 业务输出：`{ ok, latencyMs, results }`。每个结果是一行文本
  - `ref`：可解析的公司引用，格式 `firmkit-c0f012bc@company=<编码后的 slug 或 id>`
  - `text`：单行候选说明，如 `名称 (标识)`。
- 出错时返回 `{ ok:false, latencyMs, error:{ kind:"api", message:"..." } }`，换行会被压成单行。
- 上游工具：`listCompanies`。
- 中间转换：读取 `listCompanies` 的 MCP 结果，优先使用 `structuredContent`，否则解析 `content` 中的 JSON 文本；从数组或 `companies`、`items`、`results` 字段取公司列表；在适配器内按查询过滤并截断后生成公司引用。不会自动选中第一条。

## 公司对象读取

- 类型：`company`
- 地址格式：`firmkit-c0f012bc@company=<slug 或 id>`
- 示例：`firmkit-c0f012bc@company=your-company-slug`
  - 示例用于展示地址格式；实际读取时须替换为当前授权创始人名下的真实 slug 或 id。
- 业务输入：`address` 中 `company=` 后的公司 slug 或 id。
- 业务输出：`{ type:"company", data }`，`data` 为 `whoami` 返回的公司上下文。
- 上游工具：`whoami`，调用参数为 `{ company: <slug 或 id> }`。
- 中间转换：
  1. 解析并 URL 解码 `company=` 后的标识。
  2. 只通过 `ctx.mcp.call("whoami", { company })` 精确读取指定公司，不进行列表首项回退或近似匹配。
  3. 解析 MCP 结果的 `structuredContent` 或 `content` 中的 JSON 文本。
  4. 若返回内容中存在公司 slug/id，则校验其与请求标识一致，不一致时按 `OBJECT_NOT_FOUND` 拒绝。
  5. 未授权或令牌问题映射为 `OBJECT_AUTH_REQUIRED`；未知公司等映射为 `OBJECT_NOT_FOUND`；其他上游错误原样抛出。

## 未实现对象说明

- `email`：给定材料只出现 `listMail` 等名称，未给出可核对的读取工具参数 Schema 与响应结构；为避免猜测上游接口，本包未声明 `email` 对象。
- `subtitle`：给定材料中没有可核对的工具、参数或返回结构，本包未声明该对象。
- 若后续补充上游工具 Schema 与可验证响应，可按相同只读原则增加。

## 未实测情况

- 当前环境没有 Firmkit 的 OAuth 凭据，未对 `https://firmkit.cc/mcp` 做真实调用验证。
- `listCompanies` 的响应结构按常见列表命名兼容了数组以及 `companies`、`items`、`results` 三种字段；若线上实际字段不同，搜索会返回 `ok:false`，需要根据真实响应调整提取逻辑。
- `whoami` 的返回按 MCP 标准优先读取 `structuredContent`，否则解析文本 JSON；校验逻辑仅在返回内容包含 slug/id 时执行。
- `gateway.yaml` 未在本环境实际启动网关进程验证；部署后需确认网关正确注入了 `FIRMKIT_MCP_AUTHORIZATION` 请求头。
