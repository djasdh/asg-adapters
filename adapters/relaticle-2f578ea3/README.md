# Relaticle CRM 适配器（`relaticle-2f578ea3`）

本扩展包面向 Relaticle CRM 的 MCP 服务 `https://mcp.relaticle.com`，只提供只读业务原子能力：读取公司（company）、笔记（note）和任务（task）。平台身份是 Relaticle/CRM，适配器身份是 `relaticle-2f578ea3`。

## 业务输入与地址

适配器注册三种集合页对象，均支持两类地址：

- 公司：`relaticle-2f578ea3@company=page:<n>` 或 `relaticle-2f578ea3@company=id:<id>`
- 笔记：`relaticle-2f578ea3@note=page:<n>` 或 `relaticle-2f578ea3@note=id:<id>`
- 任务：`relaticle-2f578ea3@task=page:<n>` 或 `relaticle-2f578ea3@task=id:<id>`

其中：

- `page:<n>`：`n` 为正整数，范围 `1..1000000`，读取对应实体列表工具的一页。
- `id:<id>`：直接按实体 ID 读取单条记录，不依赖之前的列表、搜索或会话；返回值包装为仅含该记录的单项页。
- 地址非法时抛出带 `code: OBJECT_INVALID_REF` 的错误。

manifest 中的示例 `relaticle-2f578ea3@company=page:1`、`note=page:1`、`task=page:1` 都是上游列表工具可直接接受的格式；能否读到数据取决于部署环境的令牌与工作区权限。

## 业务输出

`resolve(address, options, ctx)` 返回：

```js
{
  type: 'company' | 'note' | 'task',
  data: {
    items: [
      {
        ref: 'relaticle-2f578ea3@company=id:<实际记录 id>',
        text: '公司 Acme (实际记录 id)',
        data: { /* 上游返回的完整记录 */ }
      }
    ],
    page: 1,
    per_page: 15,
    total: 42,
    has_more: true,
    next_page: 2
  },
  links: {
    next: { ref: 'relaticle-2f578ea3@company=page:2', text: '第 2 页' },
    prev: { ref: 'relaticle-2f578ea3@company=page:1', text: '第 1 页' }
  }
}
```

说明：

- `data.items` 每项含可解析的 `ref`、单行摘要 `text` 和该页上游记录的原样 `data`，不生成不可解析的引用。
- `links.next` 来自上游列表响应的 `next_page` 与 `has_more`；`links.prev` 在 `page > 1` 时生成；单条 `id:<id>` 读取不生成翻页链接。
- 不请求 `include`、不预取公司/笔记/任务的关联对象，也不预取后续页。
- 不提供写入、更新、删除、关系挂载、邮件、附件或上传能力。

## 上游工具与中间转换

读写均通过 `ctx.mcp.call(sourceKey, args)` 完成，`sourceKey` 是 `gateway.yaml` 中绑定的只读工具源。依据证据中的 Laravel MCP 工具类及描述中对 `get-crm-schema-tool` 的引用，默认工具名按类名 kebab-case（保留 `-tool` 后缀）绑定为：

| 业务读取 | 上游工具 | 参数 | 响应处理 |
|---|---|---|---|
| 公司列表页 | `list-companies-tool` | `{ page }` | 读取 `structuredContent`，校验 `items`、`page`、`per_page`、`total`、`has_more`、`next_page`，将每条记录包装为单个 `items` 项 |
| 公司单条 | `get-company-tool` | `{ id }` | 读取 `structuredContent.data`，包装为单项页 |
| 笔记列表页 | `list-notes-tool` | `{ page }` | 同上 |
| 笔记单条 | `get-note-tool` | `{ id }` | 同上 |
| 任务列表页 | `list-tasks-tool` | `{ page }` | 同上 |
| 任务单条 | `get-task-tool` | `{ id }` | 同上 |

中间转换如下：

- 不传 `per_page`、`filter`、`sort`、`include`，使用上游默认值，避免猜测过滤语法或预取关系。
- 上游响应优先取 `structuredContent`；若缺失则取 `content` 中第一个 `text` 并执行 `JSON.parse`。
- 每条记录必须具备字符串 `id`；列表响应的分页字段必须是预期类型，否则抛出上游响应错误。
- `text` 使用公司 `name`，笔记/任务 `title`，缺失时退化为记录 ID，并压缩为单行。
- 错误映射：上游消息含 `not found` 映射为 `OBJECT_NOT_FOUND`；含权限、能力或认证相关字样映射为 `OBJECT_AUTH_REQUIRED`；其他上游工具错误或无效响应映射为 `OBJECT_UPSTREAM_ERROR` 或普通读取错误。

## 凭据与部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放入扩展包，由网关以 `relaticle-2f578ea3` 作为扩展键加载。
2. `gateway.yaml` 的六个源均指向 `https://mcp.relaticle.com`，使用 `type: http`、`adapter_only: true`。
3. 部署环境必须设置变量 `RELATICLE_AUTHORIZATION`，其值为完整的 HTTP Authorization 头内容，例如 `Bearer <令牌>`。不要在配置文件中写入真实凭据。
4. 需要上游认证和对应工作区的读权限。没有凭据、令牌缺少读能力或角色不允许读取时，不能成功读取；上游可能要求 OAuth 授权或工作区 API 令牌。
5. 只有六个只读工具被绑定；manifest 的 `provides` 为空数组，不声明搜索引擎。

## 未实现项与未实测说明

- 未声明搜索能力。证据中只能确认存在 `SearchTool.php` 文件以及列表工具描述提到 `search`，但没有提供 `SearchTool` 的输入 schema、参数或输出结构；为避免猜测 `query`、筛选条件等参数，`index.mjs` 没有实现 `search` 引擎，`provides` 仍为空。
- 未使用 `fetch` 工具。虽然证据显示它有 `url` 参数，但生成或解析 `CanonicalRecordUrl` 所需的地址结构未在节选中给出，因此不生成 canonical URL。
- 未实现列表的 `filter`、`sort`、`include`、`per_page` 参数，因为证据未提供 `EntityFilters`、`ListQuery` 及相关过滤语法细节。
- 未对真实 Relaticle 工作区执行调用：材料没有提供可用令牌或可访问的工作区。因此分页、错误分类和工具名的实际运行结果尚未实测。
- 工具名 `list-companies-tool`、`get-company-tool` 等按 Laravel MCP 类名约定和证据中出现的 `get-crm-schema-tool` 推断；部署时应以目标服务实际 `tools/list` 结果核对。
