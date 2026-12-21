# GetLawED 南非官方法律适配器

- adapterId：`getlawed-verified-south-african-law-915f2ad7`
- 上游服务：GetLawED — Verified South African Law（`za.co.getlawed/sa-law`）
- 上游地址：`https://getlawed.co.za/api/mcp/law`（Streamable HTTP）
- 本适配器只读，不调用任何会发送咨询请求或修改上游状态的能力。

## 业务能力

### 1. 搜索 `law` 候选

业务输入：一个自然语言查询，例如法案主题、条文内容、案件名称或引注。可通过 `options.recallLimit` 指定召回数量，通过 `options.signal` 取消。

业务输出：统一的搜索结果

```js
{
  ok: true,
  latencyMs: 123,
  results: [
    {
      ref: "getlawed-verified-south-african-law-915f2ad7@law?q=...&id=...&s=...",
      text: "单行候选说明，包含标题、引注、章节、摘要或官方链接"
    }
  ]
}
```

失败时返回：

```js
{ ok: false, latencyMs: 123, error: { kind: "api", message: "失败原因" } }
```

实现只调用上游 `legal_library_search`。上游若返回 `structuredContent`，优先读取；否则解析文本内容中的 JSON；若仍为纯文本，则按空行或逐行拆成候选。候选字段按常见别名归一化：`title/name/heading`、`citation/cite/reference`、`id/document_id/...`、`section/section_number/...`、`url/source_url/...`、`snippet/excerpt/summary/...`。

### 2. 读取 `law` 对象

业务输入：一个 `law` 引用，例如：

```text
getlawed-verified-south-african-law-915f2ad7@law?q=S%20v%20Makwanyane%201995%20(3)%20SA%20391%20(CC)
```

地址参数：

- `q`：必填，URL 编码的标题或引注，用于冷启动时重新定位对象。
- `id`：可选，URL 编码的上游结果标识。
- `s`：可选，URL 编码的条文号或章节号。

业务输出：

```js
{ type: "law", data: { /* 上游 legal_get_section 返回的对象 */ } }
```

实现过程：

1. 解析引用中的 `q`、`id`、`s`。
2. 冷启动调用 `legal_library_search`，参数为 `{ query: q }`，不依赖调用者之前的搜索结果。
3. 只接受精确匹配：有 `id` 时按 `id` 精确匹配；无 `id` 时仅接受标题、引注或候选查询串与 `q` 归一化后相等的记录。若仍有多个匹配且带 `s`，按条文章节进一步精确筛选；仍不是唯一记录时抛出 `OBJECT_AMBIGUOUS`，不会擅自取第一条。
4. 调用 `legal_get_section`。若候选有 `id` 则传给 `id`；有 `citation` 则传给 `citation`；并把候选或引用中的章节传给 `section`。
5. 将上游返回对象包装为 `{ type: "law", data }`。

示例引用对应南非宪法法院著名判决 `S v Makwanyane 1995 (3) SA 391 (CC)`，用于无人值守冷启动读取。

### 3. 读取 `citation` 对象

业务输入：一个 `citation` 引用，例如：

```text
getlawed-verified-south-african-law-915f2ad7@citation?text=S%20v%20Makwanyane%201995%20(3)%20SA%20391%20(CC)
```

`text` 为必填的 URL 编码引注或法案文本。

业务输出：

```js
{ type: "citation", data: { /* 上游 legal_verify_citations 返回的核验对象 */ } }
```

实现调用 `legal_verify_citations`，参数为 `{ text: <解码后的引注文本> }`。`NOT CONFIRMED` 表示官方库未确认该引注，不表示该引注必然不存在。

## 错误语义

- `OBJECT_INVALID_REF`：地址格式错误、对象类型未知或缺少必填参数。
- `OBJECT_NOT_FOUND`：重新定位时没有精确匹配的法律对象，或上游明确返回未找到。
- `OBJECT_AMBIGUOUS`：重新定位得到多个精确匹配，且无法用章节号消歧。
- `OBJECT_AUTH_REQUIRED`：上游返回未授权、密钥无效或配额认证相关错误。
- `OBJECT_READ_FAILED`：上游调用失败、返回工具错误或响应无法作为对象读取。

## 使用的上游工具

| 上游工具 | 用途 | 本适配器传入参数 |
|---|---|---|
| `legal_library_search` | 搜索候选；读取 `law` 时重新定位精确对象 | `{ query }` |
| `legal_get_section` | 读取一个条文或判决正文 | `{ id?, citation?, section? }`，按候选项选择性传入 |
| `legal_verify_citations` | 核验单条引注 | `{ text }` |

未绑定：`bylaws_find_municipality`、`bylaws_for_place`、`zoning_scheme_for_place`、`bylaw_rules_for`（需要额外的地点或主题参数，且没有公开输入 Schema）；`find_law_firms`、`get_firm`、`check_availability`（未提供可公开冷启动定位的真实事务所示例）；`request_consultation`（会发送请求，属于写操作）。

## 未实现 `price` 对象的原因

任务列出了 `price`，但现有材料只说明 `get_firm` 可读取事务所的咨询价格和定金，未给出 `get_firm` 所需的公开标识，也没有可核验的真实事务所条目或示例。`find_law_firms` 的输入字段和返回字段同样没有 Schema。为避免伪造事务所 ID 或用空壳数据冒充价格，本版本不声明 `price` 对象，也不绑定事务所与预约相关工具。

## 部署与凭据

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 部署到扩展目录。
2. 将 `gateway.yaml` 的 `search.sources` 与 `extensions` 片段合并进网关配置；扩展键必须保持为 `getlawed-verified-south-african-law-915f2ad7`。
3. 重启网关后即可使用搜索运行时和对象解析入口。
4. 无需安装 npm 依赖；上游是远端 HTTP MCP 服务。
5. 上游免费层可在不带密钥的情况下使用（文档称每天 10 次搜索和 10 次引注核验）。`gateway.yaml` 预留了 `Authorization: "env:GETLAWED_API_KEY"`；如需使用免费密钥或付费密钥，将环境变量设为完整的 `Bearer glw_…` 值。不要在配置中写入实际密钥。若部署环境不提供该环境变量且网关不会自动省略该请求头，请删除三个 `headers` 块以匿名访问。
6. 上游文档称免费层对引注核验次数有限制；付费层解锁更多额度。本适配器不管理配额。

## 未实测情况

- 本次交付未对真实上游执行在线调用，示例引用是否在当前时刻由上游收录、是否因免费层限额被拒，需部署后实测。
- 材料未提供 `legal_library_search`、`legal_get_section`、`legal_verify_citations` 的输入 JSON Schema。实现依据上游 README 中“search”“exact text of one section or judgment”“check ... in a draft”的描述，分别采用 `query`、`id/citation/section`、`text` 字段；若真实服务使用不同字段名，需要按实际工具 Schema 调整 `index.mjs` 中三处参数构造。
- `legal_library_search` 的实际返回结构未提供；实现兼容 `structuredContent`、文本 JSON、数组字段和纯文本分块，但未验证真实响应字段覆盖度。
- `legal_get_section` 对同时传入 `id` 与 `citation` 的兼容性、以及 `section` 字段的准确命名未验证。
- 没有实现 `price`、事务所查找、可用时间、咨询提交、市政附例按地点查询等能力，原因见上文。
