# Aureum Technology 官网适配器

适配器 ID：`aureum-technology-website-7d631bc4`

## 上游

- 服务：Aureum Technology Website MCP（`com.aureum-tech/website`）
- 端点：`https://aureum-tech.com/mcp`
- 传输：Streamable HTTP，只读，公开数据，无需登录或令牌
- 仓库：`https://github.com/aureum-technology/aureum-website-mcp`
- 内容语言：德语

本适配器只绑定并调用两个只读原生工具：

- `firma_und_kontakt`：无参数，返回企业主数据与联系方式。
- `preise_abfragen`：参数 `zielgruppe`，可选值为 `firma`、`privat`、`alle`，返回当前公开价格。

上游的 `website_suchen` 是整站全文搜索，但上游材料没有给出可直接按地址读取的页面对象，也没有稳定的搜索结果标识方案；为避免生成不可解析的引用，本适配器暂不声明页面对象，也不开放搜索能力。`leistungen_auflisten` 同样不属于本适配器声明的业务对象，未绑定。

## 对象与地址

- `aureum-technology-website-7d631bc4@company=aureum`：调用 `firma_und_kontakt`，返回完整公开数据集。
- `aureum-technology-website-7d631bc4@contact=aureum`：调用 `firma_und_kontakt`，返回完整公开数据集。
- `aureum-technology-website-7d631bc4@price=firma`、`...@price=privat`、`...@price=alle`：调用 `preise_abfragen` 并传入对应 `zielgruppe`。

`company` 与 `contact` 在上游由同一个工具提供，因此两者当前返回相同数据，并非两个独立的上游接口。`company=aureum`、`contact=aureum` 是适配器为单例公开数据定义的稳定地址标签，不是上游返回的 ID。所有对象都可以冷启动 `resolve`，不依赖搜索结果、会话或之前的调用。

## 部署

1. 将 `index.mjs` 作为扩展入口，`asg-extension.json` 声明三个对象。
2. 将 `gateway.yaml` 片段合并到网关配置。
3. 网关按扩展 ID `aureum-technology-website-7d631bc4` 加载扩展，并为 `aureum_company_contact`、`aureum_prices` 两个源实例注入对应 MCP 调用。

远端传输不需要请求头或凭据，因此配置中没有 `headers` 或密钥占位。

## 响应处理与限制

- 优先使用 MCP 的 `structuredContent`。
- 若只有文本内容，则尝试按 JSON 解析。
- 若文本不是合法 JSON，则以 `{ "text": "..." }` 形式原样返回文本，不把正常文本响应误判为工具错误。
- 上游返回 `isError: true`、空响应或调用异常时，适配器抛出 `UPSTREAM_ERROR`；地址格式或取值错误时抛出 `OBJECT_INVALID_REF`。
- 价格属于公开动态数据，实际数值以上游实时返回为准。

## 凭据要求

无需凭据。上游文档明确说明该服务只提供官网公开数据、无需登录。

## 未实测说明

本适配器依据给定的仓库 README、工具说明与 MCP 注册信息编写，未在当前环境中实际请求上游。因此，以下内容尚未实测：字段级响应结构、价格工具的完整返回形状、错误文案、超时行为以及上游限流策略。实现只假设工具名称和文档列出的参数，未假设任何未在材料中出现的字段或路径。
