# Verify China Supplier 适配器

本适配器将上游 **Verify China Supplier | Supplier Check** 的 `verify_supplier` 工具映射为可独立寻址的 `company` 对象，用于按公司名称获取供应商核验档案。

## 身份与上游

- 适配器 ID：`verify-china-supplier-supplier-check-05a2c2e9`
- 对象类型：`company`
- 上游仓库：`lu7897859-tech/china-sourcing-audit`
- 上游版本：`1.0.2`，材料记录的提交：`df9b45e70ce680796ad5078e47acf956dc7bd003`
- 上游名称：`io.github.lu7897859-tech/china-sourcing-audit`
- MCP 地址：`https://x402-stable-door.lu7897859.workers.dev/mcp`
- 传输方式：Streamable HTTP（网关中写为 `type: http`）
- 文档中用于核验的工具：`verify_supplier`

## 地址与能力

地址格式：

```text
verify-china-supplier-supplier-check-05a2c2e9@company=<公司名称>
```

`<公司名称>` 会先进行 URL 解码，再作为 `company_name` 参数传给上游。按材料中的说明，上游核验的是中国供应商；地址值应是可被上游识别的公司名称。适配器不自行进行名称归一化、模糊匹配或编号转换。

示例（比亚迪股份有限公司的 URL 编码）：

```text
verify-china-supplier-supplier-check-05a2c2e9@company=%E6%AF%94%E4%BA%9A%E8%BF%AA%E8%82%A1%E4%BB%BD%E6%9C%89%E9%99%90%E5%85%AC%E5%8F%B8
```

返回的 `data` 是上游核验结果：优先采用 MCP 的 `structuredContent`；否则尝试把文本内容解析为 JSON；若文本不是 JSON，则以 `{ "report": "上游原文" }` 返回。上游结构化结果的具体字段未在材料中给出，因此 Schema 保持开放，不做字段裁剪或改写。材料没有给出可确认的公司间业务关联，适配器不生成 `links`。

不提供搜索能力：材料只说明 `verify_supplier` 可按供应商核验，未给出可查证的公司搜索或列表接口及返回结构，因此没有声明 `search` 引擎。调用方需直接提供公司名称引用。

## 部署

1. 将 `asg-extension.json` 与 `index.mjs` 放入 ASG 网关的扩展目录。
2. 合并 `gateway.yaml` 片段，确保扩展 `verify-china-supplier-supplier-check-05a2c2e9` 绑定来源 `china_supplier_audit_verify_supplier`。
3. 网关需允许访问 `x402-stable-door.lu7897859.workers.dev` 的 HTTPS 出站连接。
4. 上游为远端 MCP，无需本地进程或 npm 包；适配器只通过 `ctx.mcp.call` 调用 `verify_supplier`。

## 凭据与付费条件

材料声明无需 API Key 或注册，但采用 x402 按次付费：USDC on Base（`eip155:8453`），前 50 次调用免费，之后每次约 0.01 至 0.08 美元。这些数值来自上游 README，未经本项目复核，配额是否按 IP、会话或其他维度计算也未说明。

`gateway.yaml` 不包含认证头；适配器没有实现钱包、USDC 支付签名或 x402 支付重试。若上游返回 HTTP 402 或含 `x402`、`payment required`、`USDC` 等字样的错误，调用会以 `OBJECT_PAYMENT_REQUIRED` 失败。因此当前实现只可能在上游允许免费访问时成功，不能视为已具备付费调用能力。

## 错误语义

- `OBJECT_INVALID_REF`：地址不符合 `company=<公司名称>`，或 URL 编码、长度、控制字符校验失败。
- `OBJECT_NOT_FOUND`：上游明确返回未找到，或没有返回任何有效数据。
- `OBJECT_PAYMENT_REQUIRED`：上游要求 x402 付费。
- `OBJECT_UPSTREAM_ERROR`：上游 MCP 调用失败、返回 `isError` 或数据无法解析为可用对象。

## 未实测与风险说明

- 未对线上端点发起真实调用，未验证当前可用性、响应时间、免费额度状态及网关是否正确处理 Streamable HTTP 会话。
- 未取得 `verify_supplier` 的完整输入 Schema；代码中的参数名 `company_name` 是依据工具用途推定，这是最需要实测确认的一项。若真实 Schema 使用其他字段名，应只修改 `QUERY_FIELD`，对象地址设计无需变化。
- 输出结构未在材料中给出，解析逻辑有意保持宽松；若上游把“未找到”作为普通文本而非工具错误返回，适配器可能将其放入 `report`，此时需要按真实响应补充识别规则。
- 材料未提供其他可验证的只读定位接口，因此没有扩展额外对象或搜索入口。
