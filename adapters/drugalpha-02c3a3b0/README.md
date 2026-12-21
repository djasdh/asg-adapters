# DrugAlpha公司与药物识别适配器

适配器 ID：`drugalpha-02c3a3b0`

## 能力范围

本适配器只读访问 DrugAlpha 创新药数据库，对外提供两项业务原子能力：

1. 搜索：输入一个公司或药物名称，返回上游实体识别结果中的候选，每个候选用单行文本展示，并附带可再次读取的对象地址。
2. 对象读取：根据 `company=<名称>` 或 `drug=<名称>` 的对象地址，冷启动读取指定公司或药物对象。

本次只接入材料中有明确证据的实体识别工具 `resolve_entities`。催化剂、管线、临床、销售等工具虽然在上游说明中被提及，但材料没有给出其完整参数和返回 Schema，因此没有猜测参数或伪造对象。相关数据可在后续获得工具 Schema 后再扩展。

## 业务输入

### 搜索

搜索运行时输入为 `query` 字符串，可以是公司中文名、英文名、股票相关名称、药物标准名、研发代号或已收录别名。空查询返回空结果。`options.recallLimit` 控制最多返回的候选数，默认 10，最大 50。

### 对象读取

对象地址格式：

- `drugalpha-02c3a3b0@company=<URL编码的名称>`
- `drugalpha-02c3a3b0@drug=<URL编码的名称>`

名称可以是最直接的标准名、公司名或已收录别名。未编码的中文名称也可以直接使用；若名称包含空格、`%` 等字符，应使用 `encodeURIComponent` 编码。地址中的类型与名称必须匹配，例如 `company=恒瑞医药` 只会在公司候选中定位，`drug=SKB264` 只会在药物候选中定位。

## 业务输出

### 搜索输出

成功时返回：

```js
{
  ok: true,
  latencyMs: 123,
  results: [
    {
      ref: "drugalpha-02c3a3b0@company=...",
      text: "[公司] 名称 | 代码 ... | 别名 ..."
    }
  ]
}
```

`text` 是单行文本，保留公司或药物的名称、可取得的股票代码和部分别名。`ref` 由候选对象自身的名称编码生成，不包含猜测的内部 ID。若上游调用失败，返回 `ok:false` 和 `{ kind: "api", message }`。

### 对象读取输出

成功时返回：

```js
{
  type: "company",
  data: { /* 上游返回的原始候选对象 */ }
}
```

`type` 为 `company` 或 `drug`，`data` 保留上游候选对象原有字段，不做字段裁剪、改写或补造。没有精确匹配时抛出 `OBJECT_NOT_FOUND`；存在多个同名候选时抛出 `OBJECT_AMBIGUOUS`，不会擅自取第一项。地址格式或编码错误时抛出 `OBJECT_INVALID_REF`。上游明确返回鉴权错误时抛出 `OBJECT_AUTH_REQUIRED`，其他上游或解析错误抛出 `OBJECT_UPSTREAM_ERROR`。

## 上游工具与中间转换

唯一使用的上游工具是 `resolve_entities`，参数为：

```json
{ "query": "用户输入的名称" }
```

适配器在 `index.mjs` 中完成以下转换：

- 把业务地址解析为公司或药物类型，并对名称做 URL 解码。
- 调用 `resolve_entities`，优先读取 `structuredContent`；若缺失，则解析 `content` 中的文本 JSON。
- 从返回对象中递归收集带有名称及公司/药物类型特征的候选记录；返回结构可能是顶层数组、按公司/药物分组的对象或嵌套集合。
- 搜索时按候选自身的名称生成对象地址，并输出去重后的单行候选文本。
- 对象读取时按类型过滤候选，并对名称和已收录别名做 NFKC、大小写和空白归一化后的精确匹配。只有唯一命中才返回对象，不预取其他对象，不自动选择近似匹配项。

该转换依赖上游返回字段中的常见名称、类型、别名和股票代码表示。若上游实际 Schema 使用了材料未列出的其他字段名，转换可能需要按真实工具响应调整。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展包并启用。
2. 将 `gateway.yaml` 中的 `search.sources` 和 `extensions` 片段合并到网关配置。私有 MCP 源键为 `drugalpha_02c3a3b0_resolve_entities`，扩展键必须保持为 `drugalpha-02c3a3b0`。
3. 网关通过远程 Streamable HTTP MCP 访问 `https://drugalpha.com/mcp`，单次工具调用超时为 30 秒。
4. 在网关运行环境中提供 `DRUGALPHA_TOKEN`，然后重新加载网关配置。

## 凭据要求

DrugAlpha 服务需要账号登录和授权。此静态网关配置只能通过 HTTP 请求头传递凭据，不能完成交互式浏览器 OAuth 流程，因此实际部署需要 DrugAlpha 个人 Key：

- 在 DrugAlpha 账号的“个人 Key 管理”页面创建个人 Key。
- 将环境变量 `DRUGALPHA_TOKEN` 设置为完整的请求头值：`Bearer <个人Key>`。
- 不要把真实 Key 写入代码、配置、日志、问题反馈或共享文件。

个人 Key 的有效期和可用范围取决于账号订阅、权限和已发布数据覆盖。若使用 OAuth 连接，需要由支持 OAuth 的 MCP 客户端或网关能力另行处理；本适配器没有假定具备这种能力。

## 未实测情况

本包没有在真实 DrugAlpha 账号上实测。材料只提供了工具名 `resolve_entities`、适用场景说明、远程 MCP 地址和鉴权方式，没有提供该工具完整的输入 Schema 和成功响应样例，也没有提供可以直接匿名读取的数据样例。因此：

- 搜索返回的候选结构、名称字段、类型字段和别名格式均以实际 `resolve_entities` 响应为准；当前实现采用兼容性提取，不保证覆盖所有真实字段变体。
- 示例地址 `drugalpha-02c3a3b0@company=恒瑞医药` 和 `drugalpha-02c3a3b0@drug=SKB264` 基于上游说明中明确提到的名称，但未验证当前账号和当前发布覆盖下必然返回唯一结果。
- `resolve_entities` 的实际查询参数名按 `query` 处理；若线上 Schema 使用不同参数名，需要在获得真实 Schema 后调整，而不能把失败伪装成空结果。
- 搜索只返回实体识别候选，不代表已读取公司管线、药物进展、催化剂、临床证据或估值等下游数据。
