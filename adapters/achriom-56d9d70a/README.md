# Achriom 单源适配器（`achriom-56d9d70a`）

## 定位

本适配器只提供两项业务原子能力：

1. 一次搜索，返回 Achriom 个人媒体库中的候选引用。
2. 一次对象读取，按引用返回一个媒体条目的详情。

适配器只读访问上游，不提供新增、修改、评分、进度、列表编辑、公开页设置、观看记录等写操作。已知引用可直接冷启动读取，不依赖先搜索，也不依赖会话或上游工具列表。

## 业务输入

### 搜索

运行时入口：`engine.runtime.search(query, options, ctx)`。

- `query`：必填字符串，作为关键词传给上游 `search`。上游文档说明该工具是字面关键词匹配，不是语义搜索。
- `options.recallLimit`：可选召回上限，默认 20，最大 100。
- `options.signal`：可选取消信号。适配器在调用前和汇总前检查取消状态，但不把取消信号继续传给上游工具。

搜索会并行查询六个上游媒体类型：`book`、`movie`、`anime`、`podcast`、`game`、`manga`。结果按类型轮流交错排列，避免单一类型占满召回上限。

### 对象读取

运行时入口：`resolve(address, { signal }, ctx)`。

地址格式：

```text
achriom-56d9d70a@<对象类型>=<URL 编码后的标题>
```

示例：

```text
achriom-56d9d70a@book=Dune
achriom-56d9d70a@movie=Heat
achriom-56d9d70a@anime=Cowboy%20Bebop
achriom-56d9d70a@podcast=The%20Daily
achriom-56d9d70a@game=Outer%20Wilds
achriom-56d9d70a@comic=One%20Piece
```

对象类型与上游 `media_type` 的对应关系：

| 对象类型 | 上游 `media_type` | 说明 |
| --- | --- | --- |
| `book` | `book` | 图书 |
| `movie` | `movie` | 电影 |
| `anime` | `anime` | 动画 |
| `podcast` | `podcast` | 播客 |
| `game` | `game` | 游戏 |
| `comic` | `manga` | 上游文档的媒体类型为 `manga`，本适配器将其作为漫画对象对外暴露 |

地址解析后会校验类型、URL 解码和标题非空，然后调用上游 `get_details({ media_type, title })`。标题长度超过 500 个字符的地址视为无效引用。

## 业务输出

### 搜索结果

成功时返回：

```js
{
  ok: true,
  latencyMs: 12,
  results: [
    { ref: "achriom-56d9d70a@book=Dune", text: "Dune · Frank Herbert" }
  ]
}
```

- `results[].ref`：可直接传给对象读取的引用。
- `results[].text`：单行候选说明，包含标题，并在上游结果提供时附带 `creator`、`year`、`rating`、`status`。换行会被压缩为空格，避免网关把一条候选拆成多条。
- 搜索不会预取对象详情；候选文本只来自搜索响应本身。

失败时返回：

```js
{
  ok: false,
  latencyMs: 12,
  error: { kind: "api", message: "失败原因" }
}
```

如果六个媒体类型的搜索全部失败，返回第一个失败原因。只要至少一个类型成功，就返回成功结果；不把单个类型的失败伪装成候选。

### 对象读取结果

成功时返回：

```js
{
  type: "book",
  data: { /* 上游 get_details 返回的对象 */ }
}
```

如果上游把详情作为纯文本返回而不是 JSON，适配器返回：

```js
{
  type: "book",
  data: {
    title: "Dune",
    media_type: "book",
    details: "上游返回的原始文本"
  }
}
```

错误码：

- `OBJECT_INVALID_REF`：地址格式、对象类型或标题编码无效。
- `OBJECT_NOT_FOUND`：上游明确表示未找到，或没有返回详情。
- `OBJECT_AUTH_REQUIRED`：上游错误文本表明需要登录、授权或令牌。
- `OBJECT_INVALID_RESPONSE`：详情响应不是可用的对象。
- `OBJECT_UPSTREAM_ERROR`：其他上游错误或取消。

## 上游工具与中间转换

### `search`

- 调用参数：`{ media_type, query }`。
- 调用次数：每个查询并行调用六次，每个媒体类型一次。
- 转换：
  - 为每条候选生成 `achriom-56d9d70a@<对象类型>=<encodeURIComponent(title)>`。
  - `manga` 结果映射为 `comic` 对象。
  - 从 `structuredContent` 读取结果；也接受把 JSON 放在首个文本内容块中的响应。
  - 结果数组兼容顶层数组，以及 `results`、`items`、`matches`、`data` 字段。
  - 读取 `title` 或 `name` 作为标题，并对同一类型内的重复引用去重。
  - 只使用上游已返回的字段，不补造作者、年份、评分等值。

### `get_details`

- 调用参数：`{ media_type, title }`。
- 转换：
  - 将地址中的 URL 编码标题解码后传入。
  - `comic` 地址转换为上游 `media_type: "manga"`。
  - 优先使用 `structuredContent`；否则解析文本内容为 JSON；再否则作为纯文本详情包装为对象。
  - 上游 `isError` 响应不会被当作对象返回，而是转换为错误。

未使用、也未绑定 `lookup_item`、`add_item`、`update_*`、列表编辑、推荐、YouTube、Apple Music 预览、书籍正文检索等工具。外部数据库候选不是用户的媒体库对象，因此本适配器不把 `lookup_item` 暴露为业务对象。

## 部署

`gateway.yaml` 中为两个原生工具分别声明了独立的私有 MCP 绑定：

- `achriom_search` → 上游工具 `search`
- `achriom_get_details` → 上游工具 `get_details`

两个绑定都指向远端 Streamable HTTP 端点：

```text
https://mcp.achriom.com/mcp
```

超时时间均为 30 秒。网关的 `extensions` 键严格使用清单中的 `adapterId`：`achriom-56d9d70a`。

## 凭据要求

Achriom 是个人媒体库，上游要求注册账号，并通过 Achriom OAuth 登录。证据中没有可匿名读取的公开接口，因此本适配器没有“无凭据即可成功”的示例；所有读取都要求已登录账号中存在对应条目。

`gateway.yaml` 使用：

```yaml
Authorization: "env:ACHRIOM_AUTHORIZATION"
```

部署时需要提供环境变量 `ACHRIOM_AUTHORIZATION`，其值应为完整的 HTTP 头值，例如 `Bearer <由 Achriom OAuth 获取的访问令牌>`。本包不包含任何实际凭据、令牌或客户端密钥。

如果目标网关不能把静态 `Authorization` 头用于 OAuth 令牌，或需要由网关完成交互式 OAuth 授权、刷新令牌，则需要在网关侧配置相应的 OAuth 能力或受控代理。仅设置环境变量不能替代授权流程。

## 示例说明

- 搜索示例：查询 `Dune`，适配器会把该关键词分别发送给六个媒体类型的 `search`。
- 读取示例：`achriom-56d9d70a@book=Dune` 调用 `get_details({ media_type: "book", title: "Dune" })`。
- 示例标题是公开作品名称，不是上游内部 ID；能否读取取决于当前登录账号的媒体库中是否存在该条目，以及同一类型下标题是否唯一。

## 未实测情况与限制

- 没有在真实 Achriom 账号上实测。上游证据只给出了工具名称、部分参数和自然语言说明，没有提供完整的响应 Schema，因此响应解析采用保守兼容策略。
- OAuth 令牌如何注入网关、是否支持静态 Bearer 头、令牌刷新和交互式授权均未实测。
- 搜索工具文档说明为字面关键词匹配；如果结果以纯文本而非 JSON 或 `structuredContent` 返回，本实现不会猜测标题，因此可能返回零候选。
- 引用以“类型 + 标题”定位。标题被修改后旧引用会失效；同一类型下若存在同名条目，上游按标题返回的结果可能不唯一。适配器没有可用的稳定内部 ID 来消除这种歧义。
- `get_details` 在真实服务中可能返回嵌套包装结构；当前实现直接返回解析出的 JSON 对象，不按未证实的包装键拆包。
- 没有提供分页链接、关联对象预取或跨对象组合；需要更多候选时由调用者调整 `recallLimit` 或更换查询。
