# Sapiens Sintéticos 只读适配器

适配器 ID：`sapiens-sint-ticos-3d9780ee`

本适配器只暴露业务对象读取能力，不照搬上游工具，不提供生成、编辑、发布、上传、删除等写操作，也未声明搜索能力。上游证据中的 `article` 工具只有按 slug 读取文章的明确 Schema；`gallery` 有按 `imageId` 读取记录的明确 Schema，但没有可直接验证的文本搜索或文章列表接口，因此不猜测搜索参数和返回结构。

## 业务输入

地址由适配器 ID、对象类型和业务标识组成：

| 对象类型 | 地址格式 | 业务输入 | 说明 |
| --- | --- | --- | --- |
| `article` | `sapiens-sint-ticos-3d9780ee@article=<slug>` | 文章 slug，kebab-case | 通过上游 `sapiens_article` 的 `action=get` 读取 |
| `image` | `sapiens-sint-ticos-3d9780ee@image=<imageId>` | 图库记录的 `_id`，即 `generatedImages:_id` | 通过上游 `sapiens_gallery` 的 `action=get` 读取，不请求 base64 |
| `video` | `sapiens-sint-ticos-3d9780ee@video=<videoId>` | 图库中视频记录的 `_id` | 与图片共用 `sapiens_gallery` 的 `action=get`；上游说明视频和图片在同一张表 |

调用者只需要提供最终业务标识，不需要先取 `sessionToken`、内部表名或其他内部参数。图片和视频的 `imageId` 必须是图库记录 ID，不是文档中提到的 `img_…` 引用句柄；材料没有给出把 `img_…` 转成图库记录 ID 的完整可验证流程，因此本适配器不接收 `img_…` 作为对象 ID。

## 业务输出

成功时返回 `{ type, data }`：

- `article`：`data` 是上游 `article` 响应中的文章文档。上游明确返回 `{ found, article }`，适配器在 `found=true` 时取出 `article`。
- `image` / `video`：`data` 是上游 `sapiens_gallery action=get` 解析后的原始 JSON 对象，不裁剪字段，不主动读取 base64，也不根据未证实的字段推断媒体类型。
- 本适配器不返回 `links`，不预取关联对象，不拼装候选列表。

错误使用带 `code` 的 `Error` 抛出：

| 错误码 | 触发条件 |
| --- | --- |
| `OBJECT_INVALID_REF` | 地址不符合 `article=`、`image=`、`video=` 格式 |
| `OBJECT_NOT_FOUND` | 上游返回 `found:false`、明确的未找到错误，或 `ok:false` 且错误信息表示不存在 |
| `OBJECT_AUTH_REQUIRED` | 上游返回未登录、会话、token、401/403 等鉴权错误 |
| `OBJECT_UPSTREAM_INVALID` | 上游未返回内容、返回非 JSON 文本、空对象或缺失必要对象 |
| `OBJECT_UPSTREAM_UNAVAILABLE` | `ctx.mcp.call` 自身抛错，例如进程启动或传输失败 |
| `OBJECT_UPSTREAM_ERROR` | 其他上游业务错误 |

## 上游工具及中间转换

### `sapiens_article`

- 调用参数：`{ action: "get", slug }`
- 证据来源：`src/tools/article.ts` 中 `action = "get"` 分支使用 `slug`，上游返回 `{ found: false, slug }` 或 `{ found: true, article }`。
- 中间转换：适配器先检查 `isError`、`found`、`ok` 等外层状态，再把 `payload.article` 作为 `article` 对象的 `data` 返回。
- 没有调用 `update`、`publish`、`unpublish`、`delete`、`ensure_visuals`、`visuals_status`。

### `sapiens_gallery`

- 调用参数：`{ action: "get", imageId, includeBase64: false }`
- 证据来源：`src/tools/gallery.ts` 的 Schema 明确列出 `action=get`、`imageId`、`includeBase64`；文档说明 `imageId` 是 `generatedImages:_id`，图库同时承载图片、视频等媒体记录。
- 中间转换：仅解析 MCP 返回的 `structuredContent` 或 `content[].text` JSON，并检查外层错误标记；不把 `content` 中的二进制或文本当成对象。
- 没有调用 `list`、`upload`、`ingest`、`publish`、`refs`、`processo`、`cast`、`parts`、`link_parts`、`reprovar`、`reprovadas`、`carimbo`、`apagar` 等动作。

### 响应解析与错误归类

上游工具通过 MCP 返回 `CallToolResult`。适配器优先读取 `structuredContent`，否则读取第一个 `type=text` 的内容并 `JSON.parse`。若 `isError=true`，从文本中提取错误信息；信息命中登录、会话、token、401/403 等模式时归为 `OBJECT_AUTH_REQUIRED`，命中未找到模式时归为 `OBJECT_NOT_FOUND`，其余归为 `OBJECT_UPSTREAM_ERROR`。这只是错误归类，不伪造上游对象。

## 部署

将四个文件放入同一个扩展包目录，由 ASG 按 `asg-extension.json` 加载 `index.mjs`。`gateway.yaml` 为两个原生工具分别建立私有 `adapter_only` 绑定：

- `sapiens_article`
- `sapiens_gallery`

两个绑定都使用题目给出的真实 npm 包：`npx -y sapiens-mcp@1.129.0`，对应 `server.json` 中的 `sapiens-mcp` 1.129.0 和 `stdio` 传输。每个原生工具单独启动一个实例，符合“每个原生工具单独绑定一个实例”的要求。`extensions` 键严格等于适配器 ID，`mcp_sources` 只引用本扩展实际使用的两个源。

也可以把传输改为题目给出的远端地址 `https://www.sapiensinteticos.com/api/mcp/mcp`，但材料没有给出远端鉴权头的字段名和格式，因此没有在 YAML 中编造 `Authorization` 头或 env 占位符。

## 凭据要求

- `sapiens_article action=get` 在源码中先调用 `getSessionToken()`，因此按当前证据需要 Sapiens 登录会话。没有登录时，上游可能返回鉴权错误，适配器会映射为 `OBJECT_AUTH_REQUIRED`。
- `sapiens_gallery` 是用户图库能力，源码使用 `sessionToken`，因此同样按需要登录会话处理。
- 适配器不读取、不接收、不保存、不传递任何实际 token 或密钥；会话由上游进程按其本地登录状态或运行环境提供。
- README、manifest、index.mjs 和 gateway.yaml 中均不包含实际凭据。

## 未实测与限制

1. **示例是格式占位，不是已验证的真实标识。** 题目节选没有提供可公开读取的文章 slug、图库图片 `_id` 或视频 `_id`，因此 manifest 中的 `examples` 使用 `substitua-pelo-…` 占位。它们只展示地址格式，不能直接当作已验证可读的对象；上线前应由调用方或部署者替换为真实 slug / imageId / videoId。
2. **没有搜索能力。** 材料提到了 `src/tools/search.ts` 和 `sapiens_reference action=browse`，但没有给出 `sapiens_search` 的 Schema、参数、返回字段，也没有给出 `sapiens_reference` 的完整 Schema 与分页游标结构。按照“不猜测上游接口、不伪造 ID”的要求，本包不声明 `provides:["search"]` 和 `search_engines`。
3. **`sapiens_gallery action=get` 的返回包装未实测。** 节选中的 `gallery.ts` 只提供了 Schema 和动作说明，没有展示 `mcpGetGallery` 等后端函数的返回结构。本适配器因此不做字段级裁剪，只返回解析后的原始对象；如果实际返回是多层包装，调用者会看到包装字段，但不会丢数据。
4. **未做真实网络调用。** 文章读取、图库图片读取、图库视频读取都没有在本次环境中实际执行，登录会话、上游版本差异、字段存在性和 `found`/`ok` 的具体形式均未实测。
5. **无公开无凭据示例。** 本适配器覆盖的三个对象在证据中都需要用户会话；材料中的公开能力（如开放项目目录）不属于任务给定的 `article`、`image`、`video` 对象，因此没有混入本适配器。
