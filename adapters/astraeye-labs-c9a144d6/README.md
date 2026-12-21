# AstraEye Labs 适配器（astraeye-labs-c9a144d6）

本适配器把 AstraEye Labs 的远程 MCP 服务接入为可搜索、可按引用读取的资产对象。上游为 `io.astraeyelabs/research`（AstraEye Labs），仓库为 `alexeykovalyov/astraeye-labs-mcp`，远端地址为 `https://astraeyelabs.io/mcp`，使用 Streamable HTTP（无状态，JSON）。

## 支持的能力

- `stock=<ticker>`：按股票或 ETF 代码读取 AstraEye 可研究资产，例如 `astraeye-labs-c9a144d6@stock=NVDA`。
- `crypto=<symbol>`：按加密资产代码读取，例如 `astraeye-labs-c9a144d6@crypto=BTC`。
- 搜索：按公司名、代码或加密资产名调用上游 `find_assets`，返回可再次解析的 `stock=` 或 `crypto=` 引用。

未声明 `portfolio` 对象：现有材料只说明产品可“Score Your Portfolio”，并提到可修改观察列表、项目和 Earnings Radar，但没有给出可独立读取成员组合的工具名、入参或响应 Schema。为避免猜测接口和伪造组合数据，本适配器不暴露该对象。

## 凭据与登录条件

- 上游文档要求使用成员自己的 AstraEye Labs 账户，通过 OAuth 2.1 和 PKCE 登录；未说明任何无需凭据即可调用的 MCP 能力。
- 免费账户可使用 `find_assets` 等有限能力；文档称完整工具集需要 Space Analyst 或更高计划。本适配器只依赖 `find_assets`。
- `gateway.yaml` 只配置了静态请求头 `Authorization: env:ASTRAEYE_MCP_AUTHORIZATION`。部署环境必须把有效的 OAuth 访问令牌以完整的 `Bearer <token>` 形式注入该变量；适配器本身不执行 OAuth 授权、不刷新令牌，也不使用个人 API 令牌替代。
- 公开研究库页面可在网页端无账号阅读，但材料没有给出对应的无凭据 MCP 工具 Schema，因此本适配器不提供匿名公开数据示例。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 放入适配器目录。
2. 准备已获授权的 AstraEye Labs 访问令牌，注入环境变量 `ASTRAEYE_MCP_AUTHORIZATION`。
3. 按平台方式加载网关配置并部署适配器；不需要安装 npm 依赖。

```bash
export ASTRAEYE_MCP_AUTHORIZATION='Bearer <由 OAuth 获得的访问令牌>'
```

不要把真实令牌写入仓库、清单或本说明。

## 解析规则与错误

- 上游调用仅通过 `ctx.mcp.call('astraeye_find_assets', { query })` 发起。
- `resolve` 先调用 `find_assets`，再按返回数组中与代码及资产类别匹配的记录返回对象；不会根据模型记忆生成代码、名称或报价。
- 地址格式错误抛出 `OBJECT_INVALID_REF`；未匹配到资产抛出 `OBJECT_NOT_FOUND`；上游明确返回认证失败时抛出 `OBJECT_AUTH_REQUIRED`；响应非 JSON、缺少可解析内容或上游报错时抛出上游错误，不返回空壳对象。
- 搜索输入来自用户查询；`find_assets` 返回的每条资产映射为单行文本和可解析引用。没有资产类别的记录不会生成引用。

## 未实测情况

本适配器未连接真实 AstraEye Labs 服务进行在线验证，也未执行 OAuth 流程。代码依据材料中明确出现的工具名 `find_assets` 编写，并保守解析常见资产列表字段（`assets`、`results`、`items`、`matches`，以及可选的 `data`/`result` 包装）。如果上游实际入参或响应 Schema 与上述结构不同，调用会返回上游或解析错误，而不会伪造数据。部署前应使用已登录成员账户实际验证 `find_assets` 的入参名和返回字段。
