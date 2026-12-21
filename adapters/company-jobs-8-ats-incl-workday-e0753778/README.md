# 公司招聘职位（8 种 ATS）适配器

## 适配器身份与边界

- 适配器 ID：`company-jobs-8-ats-incl-workday-e0753778`。
- 上游平台：Apify 托管的远端 MCP 服务 `https://mcp.apify.com?tools=splee73/company-jobs-api`。
- 适配器只暴露两个业务原子能力：
  - 一次搜索：按公司域、招聘页地址、ATS slug 或 Workday 配置实际读取招聘页，返回可定位的公司对象候选。
  - 一次对象读取：读取指定公司的公开招聘页，返回该公司当前开放职位。
- 不把上游 Actor 参数逐个暴露为业务能力；不读取告警、历史变化或其他 Actor；不预取其他对象，也不在适配器内做跨公司组合、筛选或分析。

## 上游工具与参数

唯一使用的上游工具是：

```text
splee73--company-jobs-api
```

工具名来自仓库 README 对 Apify MCP 工具暴露方式的说明。输入参数来自仓库内 n8n 工作流的请求体：

```json
{
  "companies": ["stripe.com"],
  "companiesAdvanced": [],
  "newOnly": false,
  "maxJobsPerCompany": 500
}
```

适配器固定使用 `newOnly: false` 读取当前开放职位，不使用 Actor 的增量监控状态；`maxJobsPerCompany` 固定为 500，这是材料中出现的值。Workday 公司使用 `companiesAdvanced`：

```json
{
  "companies": [],
  "companiesAdvanced": [
    {
      "domain": "salesforce.com",
      "provider": "workday",
      "token": "salesforce.wd12.External_Career_Site"
    }
  ],
  "newOnly": false,
  "maxJobsPerCompany": 500
}
```

`stripe.com`、`figma.com` 和上述 Workday 配置均直接取自仓库示例，没有伪造公司或内部 ID。

## 业务输入

### 搜索

搜索输入是单个查询字符串，必须能作为一家公司的简单标识或显式 Workday 配置解析：

- 简单形式：公司域，例如 `stripe.com`、`figma.com`；也可传入材料所述招聘页 URL 或 ATS slug。
- Workday 形式：编码前的 `domain=<域>&provider=workday&token=<token>`，或直接传入 Workday 对象的 `company=` 地址值。

搜索会真实调用上游；没有职位时返回成功但空的候选列表。上游失败、参数不可解析或缺少鉴权时返回 `{ok:false, latencyMs, error:{kind:"api", message}}`。

### 对象读取

对象类型只有 `company`。地址由网关补上适配器前缀，适配器内部解析 `company=` 之后的部分：

- 简单公司：`company=stripe.com`、`company=figma.com`。
- 招聘页地址或 ATS slug：整个值做百分号编码，例如 `company=https%3A%2F%2Fboards.greenhouse.io%2Fstripe`。
- Workday 配置：将 `domain=<域>&provider=workday&token=<token>` 整体做百分号编码，例如：

```text
company-jobs-8-ats-incl-workday-e0753778@company=domain%3Dsalesforce.com%26provider%3Dworkday%26token%3Dsalesforce.wd12.External_Career_Site
```

调用者无需先取得内部 ID；公司标识、招聘页地址或 Workday 的 `domain`、`provider`、`token` 都在地址中直接给出。

## 必要中间转换

- 将 `company=` 后的值做 URL 解码。
- 若值为 `domain=...&provider=workday&token=...` 形式，则解析为 `companiesAdvanced` 中的 `{domain, provider:"workday", token}`；否则作为 `companies` 中的简单字符串。
- 固定附加 `newOnly:false` 和 `maxJobsPerCompany:500`。
- 调用 `splee73--company-jobs-api`。
- 优先读取 MCP 结果的 `structuredContent`；没有时拼接文本内容并解析 JSON。
- 接受顶层数组，或顶层对象中的 `items` 数组。若上游返回 `isError`，或仅返回一个带 `error` 的错误记录，则按上游错误处理，不把错误记录当作职位。
- 搜索从上游实际返回的职位生成公司对象候选，摘要只使用返回记录中的 `title` 或 `name`，不补造字段。

## 业务输出

### 搜索输出

单行 `text`，内容为公司标识、本次返回职位数及最多五个职位标题示例。`ref` 是完整可解析的 `company` 地址。一次查询只对应一个被查询公司候选，不把公司下的每个职位伪装成独立可寻址对象。

### 对象输出

```json
{
  "type": "company",
  "data": {
    "company": "stripe.com",
    "source": "auto",
    "jobCount": 123,
    "jobs": []
  }
}
```

- `company`：查询使用的公司域或简单标识；Workday 时为 `domain`。
- `source`：`auto` 表示由上游自动识别 ATS；`workday` 表示显式 Workday 配置。
- `jobCount`：本次上游返回并保留的职位记录数。
- `jobs`：上游扁平职位记录数组，保留原始字段，字段随 ATS 和职位而不同。材料只明确提到 `company`、`companyDomain`、`department`、`title`、`error` 等字段，因此不额外声明未查证的字段结构。

若返回空职位数组，读取抛出 `OBJECT_NOT_FOUND`。地址不可解析时抛出 `OBJECT_INVALID_REF`。上游错误文本疑似鉴权或令牌问题（`token`、`unauthorized`、`unauthrized` 的常见拼写、`forbidden`、`401`、`403`）时抛出 `OBJECT_AUTH_REQUIRED`，其余上游错误抛出 `OBJECT_UPSTREAM_ERROR`。搜索会把所有异常折叠为 `kind:"api"` 的失败结果。

未发现上游提供后续页令牌或对象级关联链接；`jobs` 是单次调用返回的数组，超过 `maxJobsPerCompany` 的部分会被上游截断，适配器不伪造 `next` 链接。

## 部署

1. 在网关接入本扩展包，入口为 `index.mjs`。
2. 网关增加私有来源 `company_jobs_api` 和扩展键 `company-jobs-8-ats-incl-workday-e0753778`，配置见 `gateway.yaml`。扩展键必须保持连字符原样。
3. 设置环境变量 `APIFY_API_TOKEN`。上游要求请求头为 `Authorization: Bearer {apify_token}`，因此该环境变量的值应为完整的请求头值 `Bearer <Apify API Token>`，而不是裸令牌；`gateway.yaml` 只保存 `env:APIFY_API_TOKEN` 占位符。
4. 不需要为 ATS 招聘页本身另行提供密钥；材料说明公开 ATS 端点免鉴权，但本适配器只通过 Apify MCP 读取，因此 Apify 账户和令牌是必需的。
5. 该 Actor 按职位数量计费（材料说明为每 1,000 个职位 1.50 美元），搜索和对象读取都会触发真实运行并计费。上游超时配置为 300000 毫秒，与仓库示例一致。

## 凭据要求

- 必需：Apify API Token，放入 `APIFY_API_TOKEN`，值为 `Bearer <token>`。
- 令牌需要能通过 `https://mcp.apify.com?tools=splee73/company-jobs-api` 运行 `splee73/company-jobs-api` Actor；运行会记入该 Apify 账户并计费。
- 未包含任何实际凭据。

## 未实测情况

- 输入材料没有提供可用 Apify 令牌，因此没有对远端 MCP 调用、真实岗位数量、计费结果或搜索结果做在线实测。
- 工具名 `splee73--company-jobs-api` 来自仓库 README；参数名和扁平职位数组形态来自仓库 n8n 工作流及其注释。未获得上游 MCP 的独立 JSON Schema，因此对 `structuredContent`、`items` 包装、空数组和错误记录的兼容处理属于基于现有证据的防御性解析。
- Workday 示例配置来自仓库，但未实测该配置当前能否返回职位；`maxJobsPerCompany:500` 为材料中的示例值，未验证上游对上限的约束及截断行为。
- 鉴权错误码通过错误文本关键字推断，未实测 Apify 在令牌缺失、过期或无权限时的确切报错文本。
