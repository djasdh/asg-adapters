# Rivalead 无账号版适配器

适配器 ID：`rivalead-no-account-29a3a50b`。平台身份与适配器身份分开：上游平台是 Rivalead 的公开 MCP 服务，适配器只暴露“发现公司”和“读取公司公开站点画像”两个业务原子能力，不照搬上游工具清单。

## 业务输入

### 搜索公司

入口：搜索运行时 `gateway.search:rivalead-no-account-29a3a50b` 的 `search(query, options, ctx)`。

- `query`：字符串，必填，表示目标市场、品类或业务需求，例如 `project management software`。
- `options.recallLimit`：可选，返回候选数上限，默认 10，最大 50。
- `options.signal`：可选，取消信号。
- 调用者只传业务查询，不需要先获取上游内部 ID，也不需要先调用其他工具。

### 读取公司画像

对象引用：`rivalead-no-account-29a3a50b@company=<domain>`，例如 `rivalead-no-account-29a3a50b@company=linear.app`。

- `<domain>`：可规范化为主机名的公司域名，允许传带协议或路径的 URL；适配器会提取并规范化主机名。
- 已知域名可直接冷启动 `resolve`，不依赖之前的搜索、会话或工具列表。

## 业务输出

### 搜索输出

成功时返回：

```json
{
  "ok": true,
  "latencyMs": 123,
  "results": [
    {
      "ref": "rivalead-no-account-29a3a50b@company=example.com",
      "text": "公司名 — example.com — 上游返回的简介"
    }
  ]
}
```

- 每条结果占一行文本，`text` 中的换行会被压平，避免被拆成多个候选。
- 只有上游候选中能解析出合法域名时才生成引用；缺少域名的候选会被丢弃，不会伪造地址。
- 失败时返回 `{ "ok": false, "latencyMs": 数字, "error": { "kind": "api", "message": "原因" } }`。

### 对象输出

`resolve` 返回 `{ type: "company", data }`。

- `data` 是上游站点拆解结果的 JSON 对象；若上游返回数组则置于 `data.items`，纯文本则置于 `data.content`。
- 上游字段原样保留，不虚构统一字段，也不预取关联页面。
- 地址非法时抛出 `OBJECT_INVALID_REF`；上游报错时抛出 `OBJECT_NOT_FOUND` 或识别到授权提示时抛出 `OBJECT_AUTH_REQUIRED`。

## 上游工具与中间转换

| 网关私有源 | 上游工具 | 实际调用参数 | 用途 |
| --- | --- | --- | --- |
| `rivalead_discover_saas` | `discover_saas_companies` | `{ "query": query }` | 按市场或需求发现 SaaS 公司候选 |
| `rivalead_teardown_site` | `teardown_website` | `{ "website": domain }` | 直接读取指定域名的公开站点拆解 |

必要的中间转换：

1. 搜索只调用 `discover_saas_companies`，递归查找响应中带 `domain`、`website`、`url`、`homepage` 等域名类字段的对象。
2. 对候选的域名类字段做 URL 解析、转小写、去 `www.`、去尾点，并用域名正则校验；然后生成 `company=<domain>` 引用。
3. `resolve` 从地址中解析域名，直接调用 `teardown_website`，不经过搜索，也不使用内部快照 ID 或会话状态。
4. 响应优先读取 `structuredContent`；否则拼接文本内容并尝试 JSON 解析，解析失败才包装为 `{ content: 文本 }`。
5. 所有上游调用均为只读；不写关注列表、不发邮件、不创建账户。

## 覆盖范围

当前只包含两项可查证为只读的能力：

- 搜索：`discover_saas_companies` 返回的公司候选。
- 对象：`teardown_website` 返回的公司公开站点拆解。

未实现定价比较、定价报告、`/vs` 页面检查、广告搜索、排行榜、追踪或工作区能力；这些能力没有在本适配器中假设参数或响应结构。广告、排行榜和定价结果也不是公司对象，未混入公司候选。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 与 `README.md` 放入同一扩展目录。
2. 将 `gateway.yaml` 中的 `search.sources` 两项私有源和 `extensions.rivalead-no-account-29a3a50b` 合并进网关配置。
3. 两个私有源都直接使用远端 Streamable HTTP 端点 `https://rivalead.com/mcp/free`；不需要安装 `rivalead` npm 包，也不使用 `npx`。仓库中的 `rivalead` 包是客户端安装器，不是本适配器的运行依赖。
4. 网关需支持 `ctx.mcp.call(source, arguments, { signal })`，并按 `gateway.yaml` 将私有源映射到真实上游工具名。
5. 单次上游调用超时为 30 秒；搜索返回候选数量由 `recallLimit` 控制，但适配器不会为了凑数而预取详情。

## 凭据要求

- 使用 Rivalead 的免账号端点 `https://rivalead.com/mcp/free`，按公开说明无需注册、无需 OAuth、无需 Bearer 令牌。
- `gateway.yaml` 不包含任何密钥或 `env:` 占位。
- 未接入需要浏览器登录的工作区端点 `https://rivalead.com/mcp`，也未配置任何写入工具。
- 如果上游未来对该端点增加鉴权，适配器会按错误文本识别并抛出或返回授权失败，不会把鉴权错误伪装成公司数据。

## 未实测情况

- 编写环境没有实际调用上游；端点可用性、限流和当前工具模式均未在线验证。
- 材料给出了上游工具名称和职责，但没有给出完整输入 Schema。`discover_saas_companies` 的 `query` 和 `teardown_website` 的 `website` 是依据文档语义采用的最小参数；若线上参数名不同，需要按实际 Schema 调整这两个调用。
- `discover_saas_companies` 的实际响应结构未提供。适配器依赖候选中存在可解析的域名类字段；若响应只含名称、内部 ID 或域名位于其他字段，搜索会返回空列表而不会编造引用。
- `teardown_website` 的实际响应字段未提供，因此对象 Schema 不做固定字段承诺；示例 `linear.app` 来自上游公开文档，但未验证该域名当前是否返回非空拆解。
- 未验证分页、候选顺序稳定性及上游是否对 `recallLimit` 提供原生限制参数；适配器仅在本地截断结果。
