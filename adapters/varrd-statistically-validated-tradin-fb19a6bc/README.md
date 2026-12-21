# VARRD 单源适配器（varrd-statistically-validated-tradin-fb19a6bc）

## 上游与地址
- 上游：VARRD — Statistically Validated Trading Edges + AI Research Engine，仓库 `varrdinc/varrd`，版本 1.1.0，注册表 ID `io.github.varrdinc/varrd`。
- 远端 MCP：`https://app.varrd.com/mcp`，传输类型为 Streamable HTTP。

## 部署方式
- `gateway.yaml` 将原生工具 `varrd_ai` 绑定为网关源 `varrd_fb19a6bc_ai`，使用远端 HTTP 传输，不启动本地进程，无需安装 npm 包。
- 仅绑定只读研究入口 `varrd_ai`；`upload_trading_data` 属于上传/写入通道，未绑定，适配器也不会调用任何写操作。
- 扩展键名即 adapterId，`mcp_sources` 引用上述源。

## 凭据与费用条件
- 按上游说明，连接并列出工具不需要 API Key，因此本配置不需要填写上游密钥；如将来网关要求鉴权，只允许使用 `env:变量名` 形式占位。
- `varrd_ai` 的研究会产生模型用量费用：未关联账户的代理初始余额为 $0，注册账户有 $2 免费额度。实际研究是否成功取决于账户余额，可能需要登录或充值，这属于使用条件而非适配器凭据。
- 本文件不包含任何实际凭据。

## 未实现对象与未实测说明
- 本次未进行任何在线实测，未验证 `varrd_ai` 的真实入参、返回结构、会话状态或计费行为。
- 上游材料没有提供任何可按稳定 ID/代码读取的股票、ETF、加密货币或已验证边（edge）的列表/详情工具 Schema，也没有公开无凭据即可读取的结构化行情接口示例。
- 因此未声明 `stock` / `etf` / `crypto` / `edge` 等对象，未实现 `engine` 搜索，也未伪造引用或空壳数据。`index.mjs` 的 `resolve` 对任何地址均返回 `OBJECT_INVALID_REF`，这是有意为之的保守实现；待拿到上游工具 Schema 后，可在不破坏现有身份的前提下补充真实对象与解析逻辑。
