# ShipChime 只读发布适配器

## 身份与范围

- 适配器 ID：`shipchime-be33d715`。
- 上游平台：ShipChime MCP，远端地址 `https://mcp.shipchime.com/mcp`，仓库 `ship-chime/shipchime-plugin`。
- 平台与适配器身份分开；地址前缀、扩展键和搜索结果引用均使用适配器 ID `shipchime-be33d715`。
- 本包只做只读查询：读取已发布版本、按关键词搜索已发布版本，不创建草稿、不提交审核、不发布、不合并想法、不修改文档，也不读取分析数据。
- 上游要求登录。当前未提供实际凭据，未对真实服务执行联网验证。

## 对外业务能力

### 1. `release` 对象：读取单个发布

地址：

```text
shipchime-be33d715@release=projects/<URL 编码的项目名>/releases/<URL 编码的版本>
```

示例：

```text
shipchime-be33d715@release=projects/Web%20App/releases/2.4.0
```

处理过程：

1. 用 `list_projects` 读取可访问项目。
2. 按项目名精确匹配。没有匹配或存在多个同名项目时停止；不会拿第一个项目代替。
3. 用 `changelog_list_releases` 按 `projectId` 和 `state: "published"` 读取发布，沿 `nextCursor` 查找版本完全相同的记录。
4. 找到多条同版本记录时停止并报错，不擅自选择。
5. 如果该发布带 `notesTruncated: true`，用其 `id` 作为 `releaseId` 调用 `changelog_get_release`，将完整记录合并回列表记录。
6. 返回 `type: "release"`，`data` 保留上游发布字段，并补充派生字段：
   - `ref`：可再次冷启动读取的单发布地址；
   - `project`：`{ id, name }`，来自上一步精确匹配的项目。

业务输入是项目名和版本，不需要调用者先取得内部 `projectId` 或 `releaseId`。

### 2. `release` 对象：读取项目发布集合

地址：

```text
shipchime-be33d715@release=projects/<URL 编码的项目名>
shipchime-be33d715@release=projects/<URL 编码的项目名>?cursor=<游标>
shipchime-be33d715@release=projects/<URL 编码的项目名>?state=published&cursor=<游标>
```

示例：

```text
shipchime-be33d715@release=projects/Web%20App
```

处理过程：

1. 精确解析项目名，再用 `list_projects` 定位唯一项目。
2. 用 `changelog_list_releases` 读取该项目已发布版本的一页，`state` 固定为 `published`。
3. 将每个带版本的发布记录转成集合项：`ref` 指向对应的单发布地址，同时保留 `text`、`version`，有则保留 `title`、`publishedAt`。
4. 返回：

```json
{
  "type": "release",
  "data": {
    "project": { "id": "...", "name": "Web App" },
    "items": [
      {
        "ref": "shipchime-be33d715@release=projects/Web%20App/releases/2.4.0",
        "text": "Web App — 2.4.0",
        "version": "2.4.0"
      }
    ]
  },
  "links": {
    "next": {
      "ref": "shipchime-be33d715@release=projects/Web%20App?cursor=...",
      "text": "下一页"
    }
  }
}
```

存在上游 `nextCursor` 时只提供 `links.next`；不预取下一页，也不伪造 `prev`。当前只接受 `state=published`，其他状态会报地址无效。

### 3. 发布搜索

- 搜索声明：`provides: ["search"]`。
- 清单 `search_engines[].id` 与运行时 `engine.id` 均为 `gateway.search:shipchime`。
- 运行时 `engine.group` 为 `gateway.search`，`engine.name` 为 `shipchime`，`displayName` 为 `ShipChime`。
- 业务输入：查询词 `query`，必填；可带 `options.recallLimit`，默认 10，范围 1 到 50。
- 实现方式：适配器自身先调用 `list_projects`，再对每个项目调用 `changelog_list_releases`（`state: "published"`），按页读取并在适配器内对版本、标题、说明及条目文字做关键词匹配。匹配是适配器侧过滤，不是上游搜索工具。
- 每个项目最多翻 20 页，命中数达到 `recallLimit` 即停止；因此结果是已发布版本的新近候选，不保证穷尽全部历史分页。
- 返回单行文本候选，每项为 `{ ref, text }`；`ref` 可直接交给 `resolve` 冷启动读取。文本中的换行被压成空格，长度截到 400 个字符。

## 上游工具、参数与中间转换

| 适配器用途 | 上游工具 | 上游调用参数 | 转换说明 |
| --- | --- | --- | --- |
| 项目定位 | `list_projects` | `{}` | 读取项目列表，按名称精确匹配；不取首项。 |
| 发布分页 | `changelog_list_releases` | `{ projectId, state: "published", cursor? }` | `projectId` 来自精确匹配的项目；`cursor` 来自集合地址查询参数或上页 `nextCursor`。把发布记录转换为单发布引用和集合项。 |
| 补全截断说明 | `changelog_get_release` | `{ releaseId }` | 仅在列表记录 `notesTruncated === true` 时调用；用返回的完整发布记录合并列表记录。 |

上游结果的解析方式：

- 优先读取 MCP `structuredContent` 对象；否则把文本内容按 JSON 解析。
- 列表兼容顶层 `projects` / `releases`、`items` 数组，以及 `data` 下的同名字段或数组。
- 翻页游标读取顶层 `nextCursor` 或 `data.nextCursor`。
- 不把 `isError: true` 的工具错误当成对象数据。
- 包含 `insufficient_scope`、`unauthorized`、`authentication` 或 `auth_required` 的错误映射为 `OBJECT_AUTH_REQUIRED`；其余上游错误映射为 `UPSTREAM_ERROR`。网络错误同样包装为 `UPSTREAM_ERROR`。

## 未实现的对象及原因

- **`note`**：上游证据中没有独立“读取发布说明/条目”的完整参数与返回约定。发布说明已包含在 `release` 的说明、摘要和条目字段中，因此没有另造一个同名或空壳对象。帮助文档虽可由 `docs_get_page` 读取，但工具参数名和搜索结果结构在节选中未完整给出，未将其冒充为 `note`。
- **`review`**：证据只说明了草稿会进入审核队列以及 `changelog_submit_for_review` 等写入动作，没有可查证的只读工具、审核状态枚举或列表返回结构。未猜测队列地址或审核状态，因此不提供 `review` 对象。
- **独立 changelog 条目**：节选没有给出 `changelog_list_entries`、`changelog_get_entry` 的可靠参数和输出字段，未实现为独立对象。

## 部署与凭据要求

- 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 作为扩展包部署到支持 ASG 0.6.2 的网关。
- `gateway.yaml` 把三个上游工具分别绑定到 `search.sources`，均为 `adapter_only: true` 的远端 HTTP MCP 源；扩展键严格为 `shipchime-be33d715`。
- 上游是需 OAuth 登录的 Streamable HTTP MCP。适配器本身不执行 OAuth 流程。
- `gateway.yaml` 使用 `Authorization: "env:SHIPCHIME_AUTHORIZATION"` 占位。部署时必须在网关进程环境中设置 `SHIPCHIME_AUTHORIZATION`，其值应为完整的 `Bearer <ShipChime OAuth 访问令牌>`。不要把令牌写入文件或仓库。
- 访问令牌会过期；需要由部署方通过 ShipChime OAuth 流程获取并在过期后轮换。若网关原生支持远端 MCP OAuth，也可以按网关文档改为原生 OAuth 连接，此时不应同时注入冲突的静态 Authorization 头。
- 三个工具的超时均设为 30000 毫秒。调用失败时没有自动重试；上游返回 `rate_limited` 目前按 `UPSTREAM_ERROR` 上报，由上层决定等待后重试。

## 错误码与返回约定

`resolve` 失败时抛出带 `code` 的错误：

- `OBJECT_INVALID_REF`：地址格式错误、编码错误、查询参数不受支持、项目名无法唯一匹配、版本不唯一等。
- `OBJECT_NOT_FOUND`：精确项目不存在，或已发布版本未找到。
- `OBJECT_AUTH_REQUIRED`：上游提示认证或权限不足。
- `UPSTREAM_ERROR`：上游工具错误、响应为空、缺少必要标识或网络调用失败。

搜索入口始终返回搜索运行时对象：

- 成功：`{ ok: true, latencyMs, results }`。
- 失败：`{ ok: false, latencyMs, error: { kind: "api", message } }`。

## 未实测情况与限制

- 没有 ShipChime 账号和有效 OAuth 令牌，未对 `https://mcp.shipchime.com/mcp` 进行真实联网调用，未验证真实响应包络、字段名、项目重名情况和分页行为。
- 依据插件文档可确认工具名 `list_projects`、`changelog_list_releases`、`changelog_get_release`，以及列表参数 `projectId`、`state: "published"`、`nextCursor` 和 `notesTruncated` 等概念；其中列表请求的游标参数名按 `cursor` 使用，`changelog_get_release` 的请求参数按 `releaseId` 使用。这两点及底层 JSON 形状未经实测，若真实工具定义不同，需要按实际 Schema 调整。
- 示例中的 `Web App` 和 `2.4.0` 来自上游文档示例，只说明地址格式；是否能读到取决于当前令牌可访问的项目和已发布版本。
- 只返回 `state: "published"` 的发布；草稿、审核中和未发布内容不会出现在对象或搜索结果中。
- 搜索是适配器侧的已发布版本标题、说明和条目文字过滤，不会搜索想法、文档或分析数据，也不调用未在证据中确认的搜索工具。
