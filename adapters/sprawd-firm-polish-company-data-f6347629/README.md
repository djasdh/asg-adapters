# sprawdz-firm-polish-company-data-f6347629

## 适配器身份与上游

- 适配器 ID：`sprawd-firm-polish-company-data-f6347629`
- 上游名称：Sprawdź firmę（Polish company data）
- 上游仓库：`MacGitarra/sprawdz-firme-mcp`
- 上游 MCP 地址：`https://macgitarra--mcp-sprawdz-firme.apify.actor/mcp`
- 传输方式：Streamable HTTP
- 平台身份：Apify Actor（`macgitarra/mcp-sprawdz-firme`）；本适配器只负责把上游工具映射为可独立寻址的 `company` 对象，不改变上游平台身份。

## 已提供对象

### `company`

- 地址格式：`sprawd-firm-polish-company-data-f6347629@company=<10位NIP>`
- 示例：`sprawd-firm-polish-company-data-f6347629@company=7740001454`
- 解析时调用上游 `sprawdz_firme`，参数为 `nip`（10 位数字）。
- 返回上游公司档案，可能包含 KRS/REGON、法律形式、地址、清算或破产状态、VAT 状态、白名单银行账户、PKD、股本、管理层及风险标记；具体字段以上游实际返回为准。
- 空结果或上游明确未找到时返回 `OBJECT_NOT_FOUND`；地址格式错误返回 `OBJECT_INVALID_REF`；缺少或无效凭据返回 `OBJECT_AUTH_REQUIRED`。

## 搜索能力

本适配器未声明 `search`。现有材料只给出了 `nowe_firmy`、`szukaj_przetargow` 等工具的名称与用途，没有可验证的输入字段和稳定的结果引用格式，因此不把猜测的查询参数或无法冷启动解析的引用暴露为搜索能力。

## 部署

将 `gateway.yaml` 合并到网关配置中。该片段为原生工具 `sprawdz_firme` 绑定一个 `adapter_only` 实例 `sprawdz_firm_company_profile`，并只暴露 `company` 对象。

网关需要能够访问远端地址：

```text
https://macgitarra--mcp-sprawdz-firme.apify.actor/mcp
```

`gateway.yaml` 中的请求头使用：

```yaml
Authorization: "env:APIFY_TOKEN"
```

由于 `env:` 占位符替换整个请求头值，环境变量 `APIFY_TOKEN` 应设置为完整的 Authorization 值：

```text
Bearer <你的 Apify API token>
```

不要将真实 token 写入仓库或配置文件。上游按调用返回数据计费，空结果和无效 NIP 不收费；具体价格以上游 Apify 页面为准。

## 凭据要求

- 上游要求 Apify API token，通过 `Authorization: Bearer <token>` 请求头发送。
- 未提供凭据时，上游调用会失败；适配器会尽量将 401、403 或凭据相关错误映射为 `OBJECT_AUTH_REQUIRED`。
- token 从 Apify Console → Settings → API & Integrations 获取。

## 未实测说明

交付环境中没有可用的 Apify API 凭据，因此未向远端发起真实调用，也未实际验证 `sprawdz_firme` 的完整响应字段、错误文本和计费行为。实现依据为上游 README 与 MCP 注册信息：只读调用 `sprawdz_firme`，并原样透传上游返回的公司档案。若上游实际字段或参数约定与文档不同，应以真实调用结果校准。

## 只读与数据限制

- 适配器仅调用只读查询工具 `sprawdz_firme`，不调用任何写操作。
- 数据来自 Open KRS、波兰财政部 VAT 白名单等上游来源，可能受上游隐私处理、覆盖范围和时效性限制。
- 返回内容不构成法律或税务意见；请遵守适用的数据保护规则，不将数据用于未经请求的营销。
