# 中国企业登记与 USCC 查询适配器

本适配器对接 The Company Atlas 提供的 **China Company Registry & USCC Lookup** 上游 MCP 服务，用于按中英文企业名称搜索中国企业登记记录，以及按统一社会信用代码（USCC）读取企业资料。

## 上游与地址

- 上游项目：`TheCompanyAtlas/china-company-registry-mcp`
- 上游说明文档：`https://github.com/TheCompanyAtlas/china-company-registry-mcp`
- 远端 MCP 地址：`https://thecompanyatlas.com/mcp/company/china`
- 传输方式：Streamable HTTP
- 已知原生工具：`China_search_companies`、`China_get_company`
- 该仓库本身不运行独立服务，适配器直接访问上述远端地址。

## 适配器身份与能力

- 适配器 ID：`china-company-registry-uscc-lookup-d8b9e119`
- 对象：`company`
- 引用格式：`china-company-registry-uscc-lookup-d8b9e119@company=CN<18位统一社会信用代码>`
- 引用示例：`china-company-registry-uscc-lookup-d8b9e119@company=CN914403001922038216`
- 搜索能力：启用 `gateway.search` 搜索入口，可按名称或统一社会信用代码搜索，返回带企业引用的单行结果。
- `resolve` 冷启动时直接按引用中的 ID 调用 `China_get_company`，不依赖此前的搜索、工具列表或会话。

`resolve` 返回 `company` 类型对象，数据为上游企业资料；搜索每条结果的 `ref` 可直接交给网关解析。搜索响应中缺少可用统一社会信用代码的记录会被丢弃，以避免生成无法解析的引用。

## 凭据与访问条件

- 上游要求通过 Google OAuth 登录授权后访问。
- 网关配置通过环境变量 `THECOMPANYATLAS_MCP_TOKEN` 注入授权请求头，值应为完整的授权头内容，例如 `Bearer <OAuth访问令牌>`；实际令牌不要写入仓库或配置文件。
- 上游说明称免费账户每个自然月有 50 个 credits，额度耗尽或未授权可能导致读取失败。
- `resolve` 遇到未授权或令牌问题时会抛出带 `OBJECT_AUTH_REQUIRED` 的错误；企业不存在时抛出 `OBJECT_NOT_FOUND`；引用格式错误时抛出 `OBJECT_INVALID_REF`。
- 搜索遇到上游错误时返回 `ok:false` 及错误消息，不伪造空结果之外的业务数据。

## 部署

本适配器不需要本地安装 npm 包或启动进程，使用 `gateway.yaml` 中的远端 HTTP MCP 配置即可。部署前设置环境变量：

```sh
export THECOMPANYATLAS_MCP_TOKEN='Bearer <OAuth访问令牌>'
```

网关片段把两个原生工具分别绑定为独立源实例，并只对适配器开放：

- `china_company_registry_get_company` → `China_get_company`
- `china_company_registry_search_companies` → `China_search_companies`

两个实例均通过 `env:THECOMPANYATLAS_MCP_TOKEN` 读取授权头。OAuth 令牌通常有时效，需要在网关外部完成刷新或在失效后更新环境变量。

## 未实测情况

本次仅依据公开目录和上游 README 中的端点、工具名称与工具说明编写，未连接真实上游进行实测，因此以下内容尚未验证：

- Google OAuth 授权流程、静态 Bearer 头是否被上游接受、令牌有效期与刷新方式；
- 免费账户额度及超出额度时的具体错误文本；
- `China_search_companies` 的完整入参 Schema（本实现按工具说明使用 `{ query }`）；
- `China_get_company` 的完整返回字段与包装结构（本实现使用 `{ id }` 调用，并兼容 `structuredContent`、JSON 文本及常见单层包装字段）；
- 上游实际返回的企业名称、成立日期等字段命名。

如上游后续调整工具入参或响应结构，需要按实际 Schema 更新 `index.mjs` 中的调用参数与字段提取规则。
