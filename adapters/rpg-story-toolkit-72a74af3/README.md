# RPG Story Toolkit 适配器

- adapterId：`rpg-story-toolkit-72a74af3`
- 上游：`https://app.rpgstorytoolkit.com/mcp`（可流式 HTTP 的远程 MCP 服务）
- 平台：RPG Story Toolkit Web / 账户项目；适配器身份与平台身份分开，仅通过 `ctx.mcp.call` 只读调用上游
- 本适配器不声明搜索能力：上游 `search` 必须指定一个项目，通用搜索入口无法在不擅取首项的前提下表达项目选择

## 业务输入

所有地址均以 `rpg-story-toolkit-72a74af3@` 开头。地址中的项目名、项目 ID、文档路径、表格路径都需要做 URL 编码（`encodeURIComponent`）。

### 1. 项目 `project`

```
rpg-story-toolkit-72a74af3@project=<项目名或项目ID，URL编码>
```

示例（格式示例，需替换为账户中实际存在的项目）：

```
rpg-story-toolkit-72a74af3@project=My%20Campaign
```

输入是用户真实的项目名或项目 ID。适配器始终把该值作为 `project` 参数传给上游，不会省略参数，也不会读取默认的第一个项目。

### 2. 文档 `document`

```
rpg-story-toolkit-72a74af3@document=<项目名或项目ID，URL编码>/<文档标题、文件夹路径或文档ID，URL编码>
```

示例：

```
rpg-story-toolkit-72a74af3@document=My%20Campaign/Start%20Here
```

斜杠前是项目，斜杠后是交给上游 `read_document` 的 `document` 参数。文档参数可以是标题、`Folder/Title` 路径或文档 ID。若标题存在重名，应使用路径或 ID；上游会自行拒绝无法唯一定位的文档。

### 3. 表格 `table`

```
rpg-story-toolkit-72a74af3@table=<项目名或项目ID，URL编码>/<表格路径或唯一表名，URL编码>
```

示例：

```
rpg-story-toolkit-72a74af3@table=My%20Campaign/Characters
```

表格地址使用项目概览中显示的表格路径（或项目中唯一的表名）。该对象只返回表格元数据，不返回记录行。

## 业务输出

`resolve` 返回 `{ type, data, links }`。

### `project`

`data` 包含：

- `project`：调用时使用的项目名或 ID
- `name`：上游概览中的项目名称
- `documents`：数组，每项包含 `path`、`words`、`links`，可解析时还包含 `ref`
- `tables`：数组，每项包含 `path`、`records`、`fields`（`label`/`type`），可解析时还包含 `ref`
- `conditions`：数组，每项包含 `name`、`entries`、`fields`
- `worldMaps`：上游概览中的世界地图说明行
- `overview`：上游返回的原始 Markdown 概览文本

`links` 包含：

- `project`：指向当前项目自身
- `document:<文档路径>`：指向对应文档对象
- `table:<表格路径>`：指向对应表格对象

### `document`

`data` 包含：

- `project`：项目名或 ID
- `path`：上游返回的文档路径
- `id`：上游文档 ID
- `title`：路径最后一段
- `markdown`：文档正文 Markdown；上游标注 `(empty)` 时为空字符串

`links` 包含 `project`，可回到项目概览。

### `table`

`data` 包含：

- `project`：项目名或 ID
- `name`：表格路径
- `records`：记录数量
- `fields`：字段数组，每项为 `{ label, type }`

`links` 包含 `project`，可回到项目概览。

## 上游工具及中间转换

| 业务对象 | 上游工具 | 传入参数 | 中间转换 |
| --- | --- | --- | --- |
| `project` | `get_overview` | `{ project }` | 解析 Markdown 概览：读取首行项目名，按 `## Documents (n)`、`## Tables (n)`、`## Conditions (n)` 分节，逐行解析文档路径/字数/链接数、表格路径/记录数/字段、条件表名称/条目数/字段，并为文档与表格生成可解析地址。保留原始 `overview` 文本。 |
| `document` | `read_document` | `{ project, document }` | 解析首行 `Document: <路径> (id <ID>)` 取得路径与 ID，其余部分作为 Markdown 正文；去除上游在标题后附加的一个空行。 |
| `table` | `get_overview` | `{ project }` | 复用项目概览解析，在 `tables` 中按完整路径匹配；目标不含 `/` 时再按唯一表名匹配。未找到或表名不唯一时报错，不取第一项。只返回元数据。 |

上游返回的 MCP 工具错误会转换为带 `code` 的错误：`OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND`、`OBJECT_INVALID_REF` 或 `OBJECT_READ_FAILED`。适配器不读取或写入其他工具，不调用任何会修改项目的工具。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展目录，保持入口文件名为 `index.mjs`。
2. 在网关环境变量中设置 `RPGST_ACCESS_TOKEN`，值为 RPG Story Toolkit 远程 MCP 可接受的 OAuth 访问令牌（Bearer Token）。`gateway.yaml` 中只使用 `env:RPGST_ACCESS_TOKEN` 占位，不写入实际令牌。
3. 网关按 `gateway.yaml` 为 `get_overview` 和 `read_document` 各绑定一个私有 `adapter_only` MCP 实例；两个实例都指向 `https://app.rpgstorytoolkit.com/mcp`。
4. 重新加载扩展，使 `extensions.rpg-story-toolkit-72a74af3.mcp_sources` 生效。

## 凭据要求

- 上游远程 MCP 需要 RPG Story Toolkit 账户登录，并使用 OAuth 2.1 授权；受保护资源元数据声明的授权服务器是 Supabase Auth，作用域为 `email`、`profile`。
- 上游代码说明：通过 Web MCP 连接账户项目需要 RPG Story Toolkit Pro；免费版仅桌面应用的本地 MCP 可用。因此 Web 令牌还需要对应账户具备 Pro 权限。
- 本适配器只接受静态 `Authorization: Bearer <token>` 头。`RPGST_ACCESS_TOKEN` 必须是已经完成 OAuth 授权后得到的访问令牌；令牌过期后需要重新获取并更新环境变量。
- 桌面本地 MCP 未被本适配器使用：任务未提供固定 npm 包或可验证的启动命令。

## 未实测情况

- 本次交付未使用任何实际账号或令牌，未对 `https://app.rpgstorytoolkit.com/mcp` 进行联网调用验证。
- 三个对象的示例地址只展示格式，不能保证在任意账户中直接解析；必须替换为账户中真实存在的项目名/ID、文档路径和表格路径。
- 未实现项目列表或项目发现能力：没有把未经完整证据确认的列表工具结果当作结构化对象，也不允许省略项目参数回退到“第一个项目”。
- 未实现搜索能力：上游搜索按项目进行，本适配器未暴露一个安全的跨项目搜索入口。
- `table` 只提供从 `get_overview` 可确认的表格元数据，不提供记录行；上游表格记录读取工具的名称与参数未在给定节选中完整出现，因此未实现记录读取。
- `conditions`（条件表）只作为项目概览中的摘要出现，未声明为独立对象。
- 未提供 `article` 独立对象；上游证据中的可读文章型内容是项目 `document`。
