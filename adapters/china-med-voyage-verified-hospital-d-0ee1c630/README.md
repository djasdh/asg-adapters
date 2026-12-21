# 中国就医通认证医院目录适配器

## 身份与范围

- 适配器标识：`china-med-voyage-verified-hospital-d-0ee1c630`
- 业务对象：`hospital`，引用格式为 `china-med-voyage-verified-hospital-d-0ee1c630@hospital=<医院标识>`。
- 对外业务能力只有两项：
  1. 搜索：一次查询返回医院候选，不自动读取候选详情。
  2. 对象读取：按已知引用冷启动读取一家指定医院，不依赖此前的搜索、会话或工具列表。
- 不提供跨医院筛选、统计、导出或批量预取；这些操作由 Agent 根据搜索结果和对象内容自行组合。

## 业务输入

### 搜索

通过搜索运行时接收自然语言查询，例如：

- `Beijing cardiology insurance direct billing`
- `上海 肿瘤 保险直付`

运行时读取 `options.recallLimit` 作为候选数量上限，实际发送给上游的 `limit` 被限制在 1 至 50，缺省为 10。空查询直接返回失败，不调用上游。

### 医院读取

输入必须是可解析的医院引用：

```text
china-med-voyage-verified-hospital-d-0ee1c630@hospital=<医院标识>
```

`<医院标识>` 会先进行 URL 解码，再作为上游 `get_hospital` 的 `id` 参数。标识为空、格式错误或编码错误时抛出 `OBJECT_INVALID_REF`。

## 业务输出

### 搜索

成功时返回单行候选列表：

```js
{
  ok: true,
  latencyMs: 12,
  results: [
    {
      ref: "china-med-voyage-verified-hospital-d-0ee1c630@hospital=...",
      text: "医院名称 | 城市 省份 | 专科 | 保险直付信息"
    }
  ]
}
```

每条 `text` 都压缩为单行，避免网关把一条候选拆成多行。没有医院标识的记录不会生成不可解析的引用，因此不会出现在候选列表中。上游错误、网络错误或空查询返回：

```js
{
  ok: false,
  latencyMs: 12,
  error: { kind: "api", message: "失败原因" }
}
```

### 医院读取

成功时返回：

```js
{
  type: "hospital",
  data: { /* 上游医院对象，保留原始字段 */ }
}
```

如果上游返回 `{ "hospital": { ... } }` 包装，适配器会解包其中的医院对象。响应不是对象、缺少医院名称或上游明确报未找到时抛出 `OBJECT_NOT_FOUND`；上游报鉴权、未授权或禁止访问时抛出 `OBJECT_AUTH_REQUIRED`。本包不返回 `links`，也不在读取时预取关联数据。

## 上游工具与中间转换

| 业务动作 | 上游工具 | 参数 | 中间转换 |
| --- | --- | --- | --- |
| 搜索候选 | `search_hospitals` | `query`：压缩为单行的查询文本；`limit`：1–50 的候选上限 | 优先读取 `structuredContent`，否则拼接 `content[].text` 并尝试按 JSON 解析。从数组或 `hospitals`、`results`、`items`、`data` 包装中取候选行；用 `id`、`hospital_id` 或 `slug` 生成医院引用；把名称、城市、省份、专科和保险直付字段压成单行摘要。 |
| 读取医院 | `get_hospital` | `id`：从医院引用解码出的上游标识 | 优先读取 `structuredContent`，否则解析文本内容；识别并解包 `hospital` 字段；保留上游对象字段作为 `data`。 |

两类调用均只通过 `ctx.mcp.call` 完成，没有直接网络访问，也没有额外依赖。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 与 `README.md` 放入适配器目录。
2. 将 `gateway.yaml` 中 `search.sources` 的两个私有 MCP 绑定和 `extensions` 下的扩展配置合并进网关配置。`extensions` 键必须保持为 `china-med-voyage-verified-hospital-d-0ee1c630`，不能改成下划线形式。
3. 两个绑定都指向同一个公开远端 `https://www.chinamedvoyage.com/mcp`，分别绑定 `search_hospitals` 与 `get_hospital`，均为 `adapter_only`，由适配器内部使用。
4. 网关需要能通过 HTTPS 访问该远端，并为两个工具各预留至少 30 秒调用超时。部署后先用 `tools/list` 核对工具名与入参 Schema，再加载搜索运行时并验证示例引用。

## 凭据要求

上游注册表把该服务声明为只读公开 HTTP MCP 端点，未声明需要 API Key、OAuth 或其他凭据，因此 `gateway.yaml` 没有配置 `headers` 或密钥环境变量。若实际部署时上游改为要求鉴权，应在网关绑定中补充 `Authorization: "env:NAME"` 之类的环境变量占位，并在网关进程环境中提供对应值；凭据不得写入本适配器源文件或 README。

## 未实测情况与证据边界

- 本次生成没有联网调用上游，也没有在真实网关中加载该扩展；以下内容属于部署前必须实测的对接点。
- 任务节选只提供了注册表条目，包括服务名称、版本、描述“按城市、专科和保险直付检索 108 家认证中国医院”、只读属性以及远端地址，没有附带 `tools/list` 结果或 `inputSchema`。
- 因此，`search_hospitals`、`get_hospital` 两个工具名，`query`、`limit`、`id` 三个参数名，以及候选包装字段和医院对象字段，都是按注册表描述与常见 MCP 约定实现的对接假设。若实测 Schema 不同，应修改 `index.mjs` 中的工具名、参数映射和结果提取逻辑，而不是在调用侧传入内部 ID。
- manifest 示例引用使用的医院标识 `pumch` 只展示引用格式，尚未确认一定存在于上游目录；上线前应以真实搜索结果返回的医院标识替换或补充示例，并确认能直接冷启动读取。
- 搜索摘要字段的兼容顺序覆盖了常见命名，但未验证上游每一种直付信息形态。若上游把直付条件放在嵌套对象或不同字段中，摘要可能缺少该信息，不过医院原始对象仍会完整保留在读取结果中。
