# 계약나침반 Contract Compass 适配器

## 上游

- 适配器 ID：`app-sallim-contract-compass-a9345c4e`
- 上游标识：`app.sallim/contract-compass`
- 上游版本：`1.115.11`
- 仓库：<https://github.com/sallim-app/contract-compass>
- 远端地址：`https://contract.sallim.app/mcp?via=official`
- 传输方式：Streamable HTTP

该上游提供韩国公共采购法令的确定性合同方式判定、法令条文检索、合同细则检索，以及来自 law.go.kr 的判例和法令解释。适配器只读，不绑定或调用 `report_issue`。

## 部署

`gateway.yaml` 通过远端 HTTP 直接接入上游，不需要安装 npm 包，也不需要本地进程。每个原生工具单独绑定为一个 MCP 源：

- `decide_contract_method`：合同方式规则引擎判定；
- `get_law_article`：读取现行法令条文全文。

`index.mjs` 只通过 `ctx.mcp.call` 调用这两个已绑定的工具。网关分发地址时会先按首个 `@` 识别插件。

## 对象与地址

### `contract`

表示一次合同方式判定请求及其上游判定结果。

```text
app-sallim-contract-compass-a9345c4e@contract?contract_type=물품&estimated_price=20000000&agency_type=국가기관
```

参数：

- `contract_type`：必填，合同类型，例如 `물품`、`용역`、`공사`；
- `estimated_price`：必填，估算价格，单位为韩元，正整数字符串；
- `agency_type`：可选，机构类型，例如 `국가기관`。

适配器将地址参数转换为 `decide_contract_method` 的 `contract_type`、`estimated_price`、`agency_type` 参数，并原样返回上游判定数据。

### `law`

表示一部法令的一个现行条文。

```text
app-sallim-contract-compass-a9345c4e@law?law_name=국가를+당사자로+하는+계약에+관한+법률+시행령&article_no=제26조
```

参数：

- `law_name`：必填，法令名称，例如 `국가를 당사자로 하는 계약에 관한 법률 시행령`；
- `article_no`：必填，条文编号，例如 `제26조`。

地址中的 `+` 按 URL 查询参数规则还原为空格。适配器调用 `get_law_article`，返回上游现行条文数据；上游若以警告字段提示法条内部引用未整理，警告随数据保留。

以上两个 ref 都可由已知地址直接冷启动解析，不依赖之前的搜索、工具列表、会话或对话。

## 凭据和限制

- 免费访问不需要 API Key，上游按 IP 限制为每天 50 次调用（全工具合计）。
- 上游存在付费提额方案，但所给节选没有说明密钥应放入哪个请求头或参数，因此本适配器未配置认证头；遇到上游认证错误时返回 `OBJECT_AUTH_REQUIRED`。
- 上游限流或服务故障返回工具错误时，适配器返回 `OBJECT_UPSTREAM_ERROR`；条文不存在返回 `OBJECT_NOT_FOUND`；地址格式或参数非法返回 `OBJECT_INVALID_REF`。
- 适配器不把工具错误包装为业务对象，也不猜测判例 ID 或其他未给出结构的对象。
- 所给节选未包含 `search_law`、`search_cases` 等工具的完整输入输出 Schema，也没有稳定的结果引用格式，因此未声明搜索入口或虚构可解析的法令、判例 ID。

## 未实测情况

本次交付未联网调用上游，也没有执行线上 `tools/list` 或用真实地址做端到端读取测试。节选只给出了工具名称与用途说明，未附完整原生 `inputSchema`；适配器按这些说明映射了上述参数名，并同时兼容 `structuredContent` 与文本 JSON 两种 MCP 响应形式。上线前应以实际 `tools/list` 的输入 Schema、返回结构和免费额度策略核对参数名及返回内容。

该服务仅提供信息参考，不构成法律意见；实际发包前仍需向主管合同部门确认现行法令和机构细则。
