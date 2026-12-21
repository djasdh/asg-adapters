# CreatorFlow 创流适配器

适配器 ID：`shj1995-creatorflow-194a7347`  
上游项目：`shj1995/CreatorFlow`  
实现版本：`0.1.0`  
对外能力：对象读取 + 一个通用搜索入口。

本适配器把本机 CreatorFlow 中的作品、渠道账号、发布模板和本地设置整理成四类业务对象，只通过上游 MCP 做只读访问。跨对象比较、批量分析、导出和发布操作由 Agent 在获取对象后自行处理，本包不提供写操作。

## 对象与业务输入输出

| 对象 type | 业务含义 | 业务输入 | 输出 `data` | 上游读取工具 |
| --- | --- | --- | --- | --- |
| `video` | 视频作品/稿件 | 作品 ID，如 `video=demo-work-1` | 上游作品对象，保留标题、状态、各平台资料和发布状态 | `get_work`，参数 `{ id }` |
| `channel` | 发布渠道账号 | 账号 ID，如 `channel=acc-default` | 上游账号对象，包含名称、默认标记、启用平台等 | `list_accounts`，参数 `{}` |
| `workflow` | 可复用发布工作流模板 | 模板 ID，如 `workflow=tpl-demo-1` | 上游模板对象，包含名称、描述、标签、默认平台等 | `list_templates`，参数 `{}` |
| `user` | 当前本机工作区用户/设置视图 | 固定值 `user=local` | 上游设置对象并补充 `id: "local"` | `get_settings`，参数 `{}` |

对象读取统一返回 `{ type, data, links? }`。其中：

- `video` 与 `workflow` 若上游数据中带有 `accountId`（或兼容字段 `account_id`），会附带 `links.channel` 指向对应 `channel` 对象。
- 只生成链接，不预取关联对象；调用者需要时再按链接读取。
- `channel` 通过 `list_accounts` 的全量结果做精确 ID 匹配，不把近似名称或列表首项当作目标；找不到时返回 `OBJECT_NOT_FOUND`。
- `workflow` 同理通过 `list_templates` 做精确 ID 匹配。
- `user=local` 把 `get_settings` 的结果包装为本地用户对象；其他 `user=...` 值返回 `OBJECT_NOT_FOUND`。

## 业务能力一：搜索候选

调用方式：搜索运行时 `search(query, options, ctx)`，对应扩展搜索入口 `gateway.search:shj1995-creatorflow-194a7347`。

业务输入：

- `query`：必填搜索词，空字符串返回失败。
- `options.recallLimit`：可选召回条数，缺省 10，最大 50。

上游工具与转换：

1. `list_works`，参数 `{ q: query, limit }`，读取上游检索出的作品候选。
2. `list_accounts`，参数 `{}`，在适配器内按账号名称、备注和 ID 做包含匹配，补足渠道候选。
3. `list_templates`，参数 `{}`，在适配器内按模板名称、描述、标签、默认平台和 ID 做包含匹配，补足工作流模板候选。
4. 三类候选按轮询方式合并并截断到 `recallLimit`，每条结果包含可再次解析的 `ref` 和单行 `text`。文本中的换行被压缩为空格，避免一条记录被显示成多个候选。

输出：

- 成功：`{ ok: true, latencyMs, results: [{ ref, text }] }`。
- 失败：`{ ok: false, latencyMs, error: { kind: "api", message } }`。

注意：`text` 只用于展示，不应被用来反推 ID；后续读取应使用结果中的 `ref`。

## 上游访问与中间转换

所有上游访问均由 `ctx.mcp.call(source, args)` 完成，`source` 是 `gateway.yaml` 中绑定的私有源名：

- `cf_list_works` → `list_works`
- `cf_get_work` → `get_work`
- `cf_list_accounts` → `list_accounts`
- `cf_get_account` → `get_account`
- `cf_list_templates` → `list_templates`
- `cf_get_settings` → `get_settings`

返回值解析顺序：

1. 优先使用 MCP 结果中的 `structuredContent`。
2. 否则读取 `content` 中 `type: "text"` 的文本并整体解析为 JSON，不把普通文本错误当作业务数据。
3. 对常见包装结构（如 `{ work: ... }`、`{ settings: ... }`、`{ items: [...] }`、`{ works: [...] }`、`{ accounts: [...] }`、`{ templates: [...] }`）做解包。
4. 上游 `isError` 或调用异常会转换为带 `code` 的错误：`OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或 `UPSTREAM_ERROR`。网络/上游异常不会被静默忽略。

`cf_get_account` 已绑定到网关，但当前对象读取路径主要使用 `list_accounts` 做精确匹配；保留该绑定便于后续在不改变已有读取语义的情况下使用。

## 地址格式

统一地址：

```text
shj1995-creatorflow-194a7347@<type>=<percent-encoded-id>
```

示例：

```text
shj1995-creatorflow-194a7347@video=demo-work-1
shj1995-creatorflow-194a7347@channel=acc-default
shj1995-creatorflow-194a7347@workflow=tpl-demo-1
shj1995-creatorflow-194a7347@user=local
```

其中 `video`、`workflow` 的示例 ID 用于说明地址格式；实际 ID 取决于本机 CreatorFlow 数据库，若本机不存在会返回 `OBJECT_NOT_FOUND`，应使用搜索返回的 `ref`。`channel=acc-default` 与 `user=local` 在标准默认库下可直接读取。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展包目录。
2. 本机需要正在运行的 CreatorFlow 桌面端，或具备同等本地 HTTP MCP 服务的实例。默认端点为 `http://127.0.0.1:28650/mcp`；若在 CreatorFlow 设置中修改了本地监听端口，请同步修改 `gateway.yaml` 中所有 `url`。
3. 网关使用固定扩展键 `shj1995-creatorflow-194a7347`，并引用六个私有 MCP 源；六个源均为 `adapter_only: true`，不会直接暴露为原生工具。
4. 搜索运行时身份为 `gateway.search:shj1995-creatorflow-194a7347`，与 `asg-extension.json` 的 `search_engines[0].id` 一致。

## 凭据要求

- 本包不访问 B 站、抖音、小红书、视频号或快手的外部网页接口，不读取平台 Cookie，也不需要平台登录态。
- 唯一可能的凭据是 CreatorFlow 本地 HTTP API 的 API Key。`gateway.yaml` 通过 `Authorization: env:CREATORFLOW_API_KEY` 引用环境变量，不包含实际密钥。
- 桌面端未设置 API Key 时，应删除各源下的 `headers.Authorization` 配置，或让环境变量为空；桌面端设置了 API Key 时，把同一值放入部署环境的 `CREATORFLOW_API_KEY`。
- 未设置 API Key 且上游允许本地匿名访问时，读取不需要任何凭据。

## 未实测说明

- 本次是在无运行中的 CreatorFlow 实例、无本机数据库的环境下编写，未对真实上游执行端到端调用，也未验证本机具体作品 ID、模板 ID 是否存在。
- 上游仓库节选未包含 MCP 工具清单的完整正文；`gateway.yaml` 中的读工具名按 CreatorFlow 的 MCP 分发结构与 REST 处理器命名绑定。部署时建议先对运行中的实例执行 `tools/list` 核对；若上游版本改名，只需调整 `gateway.yaml` 各源的 `tool` 字段，`index.mjs` 中的私有源名不变。
- 搜索当前严格依赖 `list_works`、`list_accounts`、`list_templates` 三个工具同时可用；任一失败时搜索整体返回 `ok: false`，不会把缺失类别当成“没有结果”。
- `get_settings` 的返回结构若因版本变化不再可解包，`user=local` 会返回 `UPSTREAM_ERROR`，不会伪造设置内容。
