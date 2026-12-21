# xstate 单源适配器

适配器 ID：`xstate-66d50112`

上游为 xstate 的官方 MCP 服务，提供业务邮箱、日历、Storage（文件）和联系人能力。本适配器只暴露只读业务原子能力：一次语义搜索返回候选，一次对象地址读取返回指定对象。不暴露发信、建草稿、修改、删除或分享等写操作。

## 业务输入

### 搜索

搜索能力无需业务参数以外的输入，由查询文本触发，召回数量由 `recallLimit` 控制，最终限制在 1 到 50，未提供时默认 10。

搜索会并行调用三个只读上游工具：

- `email_search`：按语义搜索可读邮箱中的邮件正文和附件文本。
- `storage_search`：按语义搜索可打开的 Storage 文件和可读邮件内容。
- `audience_suggest_contacts`：按姓名或邮箱片段查找联系人。

候选中的每个引用都可直接交给对象读取。上游结果缺少必要标识时，该候选会被跳过，不生成不可解析的引用。单个来源失败而其他来源成功时仍返回成功结果；全部来源失败时返回 `ok:false` 和 `error.kind:"api"`。

### 对象地址

| 对象类型 | 地址格式 | 示例 |
| - | - | - |
| 邮件会话 | `xstate-66d50112@email=<mailboxId>/<threadId>` | `xstate-66d50112@email=mb_example/thread_example` |
| 日历事件 | `xstate-66d50112@event=<mailboxId>/<eventId>` | `xstate-66d50112@event=mb_example/evt_example` |
| 联系人 | `xstate-66d50112@contact=<personId>` | `xstate-66d50112@contact=person_example` |
| 文件或文件夹 | `xstate-66d50112@file=<itemId>` | `xstate-66d50112@file=item_example` |

地址中 `=` 后由 `/` 分隔的每一段都按 URL 编码解析。示例中的 ID 仅为格式示例，实际读取需使用搜索结果或上游返回的真实标识。

## 业务输出

### 搜索输出

成功：

```json
{
  "ok": true,
  "latencyMs": 12,
  "results": [
    {
      "ref": "xstate-66d50112@email=mb_example/thread_example",
      "text": "标题 | 发件人 · 时间 | 命中段落"
    }
  ]
}
```

失败：

```json
{
  "ok": false,
  "latencyMs": 12,
  "error": { "kind": "api", "message": "失败原因" }
}
```

每条 `text` 都被压成单行，防止被网关拆分。邮件候选至少需要 `threadId` 和邮箱标识；文件候选至少需要 `itemId`、`fileId` 或 `id`；联系人候选至少需要 `personId` 或 `id`。

### 对象读取输出

`resolve` 返回：

```json
{
  "type": "email",
  "data": {}
}
```

`data` 保留上游工具返回的对象或集合数据。上游错误转为带 `code` 的错误，常见代码：

- `OBJECT_AUTH_REQUIRED`：缺少令牌、令牌无效或权限范围不足。
- `OBJECT_NOT_FOUND`：对象不存在或不可见。
- `OBJECT_INVALID_REF`：地址格式、编码或标识数量不正确。
- `OBJECT_UPSTREAM`：上游网络、协议或其他失败。

## 上游工具与中间转换

| 业务能力 | 上游工具 | 中间转换 |
| - | - | - |
| 搜索邮件候选 | `email_search` | 传入 `q` 与 `limit`；从 `results`、`items`、`hits` 或 `matches` 中取候选；用 `mailboxId` 或 `mailbox.id` / `mailbox.mailboxId` 加 `threadId` 组成邮件会话引用；用主题、发件人、时间和段落组成单行文本。 |
| 搜索文件候选 | `storage_search` | 传入 `q` 与 `limit`；从同名候选数组取结果；用 `itemId`、`fileId` 或 `id` 组成文件引用；用名称和段落组成单行文本。 |
| 搜索联系人候选 | `audience_suggest_contacts` | 仅传入 `q`；从 `results`、`items`、`contacts`、`people` 或 `suggestions` 取结果；用 `personId` 或 `id` 组成联系人引用；用姓名、显示名或邮箱生成单行标签。 |
| 读取邮件会话 | `email_get_thread` | 将引用中的邮箱标识和会话标识直接作为 `mailboxId`、`threadId`。不预取其他会话或附件内容。 |
| 读取联系人档案 | `audience_get_person` | 将引用中的标识作为 `personId`。 |
| 读取日历事件 | `calendar_get_event` | 将引用中的邮箱标识和事件标识作为 `mailboxId`、`eventId`。 |
| 读取文件或文件夹 | `storage_get_item` | 将引用中的标识作为 `itemId`。 |

所有调用只通过 `ctx.mcp.call` 完成，不访问文件、网络或其他服务。上游 MCP 结果优先读取 `structuredContent`；没有时解析 `content[].text` 中的 JSON。`isError` 结果会被解析为上游错误并映射错误代码。

## 部署

网关片段固定使用 stdio 启动：

```yaml
command: npx
args: ["-y", "@xstate-app/mcp@0.1.0"]
```

需要 Node.js 20 或更高版本，并允许 `npx` 拉取 npm 包 `@xstate-app/mcp@0.1.0`。版本来自上游 `server.json` 中登记的固定 npm 包。每个上游工具单独绑定一个实例，全部为 `adapter_only` 私有来源，并放入 `extensions.xstate-66d50112.mcp_sources`。

超时设置为 60 秒，以容纳大邮箱的语义搜索；上游包本身的单次请求默认超时也是 60 秒。

## 凭据要求

必须设置环境变量：

```text
XSTATE_API_TOKEN
```

在 `gateway.yaml` 中只能通过 `env:XSTATE_API_TOKEN` 引用。令牌在 xstate 的“Settings → Apps and API → Personal tokens”中创建，用途选择“Use tools”，并按需授予邮件读取、日历读取、Storage 读取和联系人读取范围。

没有令牌时，上游服务仍可启动并列出工具，但实际工具调用会返回 `missing_token`，本适配器会将其映射为 `OBJECT_AUTH_REQUIRED`。搜索和对象读取都依赖真实令牌，没有无需凭据即可读取的公开动态数据。

不要将真实令牌写入仓库、镜像或 README。

## 未实测情况

本次只依据仓库源码、README 和 `tools.json` 节选实现，没有可用的 `XSTATE_API_TOKEN`，因此未对真实 xstate 服务进行在线验证。

尤其需要说明：所给材料包含 `email_get_thread` 的完整输入字段，以及联系人、日历、Storage 相关工具的名称和用途，但没有包含这些工具完整的输入 Schema 和响应样例。实现中使用了以下约定并在代码里做了字段兼容：

- `calendar_get_event` 使用 `mailboxId` 与 `eventId`。
- `audience_get_person` 使用 `personId`。
- `storage_get_item` 使用 `itemId`。
- 搜索响应可能位于 `results`、`items`、`hits`、`matches`、`contacts`、`people` 或 `suggestions` 字段。

如果真实服务返回的字段名或参数名不同，需要按实际响应调整映射后再上线。`storage_search` 的 `limit` 参数也未在节选中完整展示，当前按与邮件搜索相同的 1 到 50 范围传入。
