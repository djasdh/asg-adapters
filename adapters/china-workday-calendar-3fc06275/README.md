# China Workday Calendar 软件包漏洞适配器

## 上游与地址

- 上游服务：China Workday Calendar（MCP 清单名 `io.github.walkley/cn-calendar`）
- 代码仓库：https://github.com/walkley/x402-content-site
- 远端 MCP 地址：`https://mvqz0m8d6g.execute-api.ap-northeast-1.amazonaws.com/mcp`
- 传输方式：Streamable HTTP，无会话；通过网关的 `http` 传输直接访问。
- 本适配器绑定上游原生工具 `package_advisories`，对应服务端的软件包漏洞查询能力，数据来源为 OSV.dev。

## 提供的对象

- `package`：按生态系统、包名和精确版本读取软件包版本及其漏洞公告列表。生态系统支持 `npm`、`PyPI`、`Go`、`crates.io`、`Maven`。
- `vulnerability`：读取指定软件包版本下的一条漏洞公告，可按公告主 ID 或别名定位。

地址格式：

- `china-workday-calendar-3fc06275@package=<ecosystem>:<name>@<version>`
- `china-workday-calendar-3fc06275@vulnerability=<ecosystem>:<name>@<version>/<advisory-id>`

示例：

- `china-workday-calendar-3fc06275@package=npm:lodash@4.17.20`
- `china-workday-calendar-3fc06275@package=npm:left-pad@1.3.0`
- `china-workday-calendar-3fc06275@vulnerability=npm:lodash@4.17.20/CVE-2021-23337`

两个对象都支持冷启动 `resolve`，不依赖之前的搜索、工具列表或会话。读取 `package` 时，返回数据中的每条公告会生成一个指向 `vulnerability` 的链接；读取 `vulnerability` 时会生成指回所属 `package` 的链接。

## 调用链

1. 解析地址中的生态系统、包名和版本；漏洞地址还会解析公告 ID 并做 URI 解码。
2. 调用网关源 `cn_calendar_pkg_advisories`，实际执行上游工具 `package_advisories`，参数为 `ecosystem`、`name`、`version`。
3. 优先读取 MCP 的 `structuredContent`，否则解析文本内容中的 JSON。
4. 校验响应中存在 `advisories` 数组；`package` 直接返回该结果，`vulnerability` 在主 ID 或别名中查找指定公告，找不到时抛出 `OBJECT_NOT_FOUND`。
5. 上游返回支付要求或免费额度耗尽时抛出 `OBJECT_AUTH_REQUIRED`；其他调用或解析失败抛出 `OBJECT_UPSTREAM_ERROR`。

## 凭据与配额

- 不需要静态 API Key 或登录凭据；配置中没有写入任何实际凭据，也不需要额外请求头。
- 上游 `POST /mcp` 提供免费每日额度，在额度内可直接读取。
- 免费额度耗尽后，上游按 x402 方式返回付款要求。本适配器的 `gateway.yaml` 未包含钱包、支付头或自动付款配置，因此额度外使用需要由上层调用链另行具备 x402 支付能力；当前只保证免费额度内的无凭据读取路径。
- 如果上游返回 402 或付款链接文本，适配器会明确返回 `OBJECT_AUTH_REQUIRED`，不会把付款提示当作业务数据。

## 部署方式

`gateway.yaml` 将远端 HTTPS MCP 服务直接绑定为网关源 `cn_calendar_pkg_advisories`，超时时间为 30 秒。部署环境只需能访问该公网地址，无需克隆上游仓库、安装 npm 依赖或运行本地服务。适配器入口为单文件 `index.mjs`，仅使用 `ctx.mcp.call` 访问上游，不执行写操作。

## 搜索能力

上游节选未提供可用的搜索、列表或模糊匹配工具；`package_advisories` 需要明确的生态系统、包名和精确版本，因此本适配器未声明搜索能力，也不根据包名猜测版本或漏洞 ID。

## 未实测情况

编写时未对线上端点发起实际调用。以下内容依据仓库 README 和 MCP 清单编写，尚未现场验证：

- 免费每日额度的具体数值及当前是否仍可用。
- 上游 MCP 工具 `package_advisories` 的实际输入 Schema；实现采用文档对应路由中的 `ecosystem`、`name`、`version` 参数名。
- 上游通过 `structuredContent` 还是文本 JSON 返回业务数据；实现同时兼容两种情况。
- 示例地址在实际数据中的命中情况，以及额度外 402 错误的具体文本格式。
- 上游只读工具在网关中的实际超时表现。
