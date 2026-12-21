# stormhop-kurlo-98913449

Kurlo 工作区只读适配器。它把 Kurlo 本地 MCP 服务中的“已保存 API 请求”暴露为可寻址对象，并提供基于这些请求的搜索能力。适配器身份为 `stormhop-kurlo-98913449`，与 Kurlo 上游身份分开。

## 业务能力与输入

### 搜索

- 入口：`engine`，`group` 为 `gateway.search`，`name` 为 `stormhop-kurlo-98913449`，`id` 为 `gateway.search:stormhop-kurlo-98913449`。
- 输入：`query` 为搜索文本；`options.recallLimit` 为最大候选数，默认 10，上限 100。
- 输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`。`ref` 指向 `api` 对象，`text` 为单行展示文本。
- 失败输出：`{ ok: false, latencyMs, error: { kind: 'api', message } }`。

### `api` 对象

- 地址：`stormhop-kurlo-98913449@api=<collection>/<request>`
- 示例：`stormhop-kurlo-98913449@api=Smoke/Ok`（示例来自上游测试夹具，实际工作区可替换为任意已保存请求）。
- 输入：地址中的 `<collection>/<request>` 即上游请求标识，调用者不需要先获取内部 ID。
- 输出：`{ type: 'api', data, links }`。上游返回结构化内容时，`data` 是结构化结果并附带规范化的 `request` 字段；上游仅返回文本时，`data` 为 `{ request, content }`。`links.collection` 指向当前工作区请求集合。
- 失败：地址非法抛 `OBJECT_INVALID_REF`；上游明确未找到时抛 `OBJECT_NOT_FOUND`；其他上游错误抛 `UPSTREAM_ERROR`，`UPSTREAM_PARSE_ERROR` 表示无法解析列表结果。

### `collection` 对象

- 地址：`stormhop-kurlo-98913449@collection=current`
- 含义：Kurlo 当前工作区中已保存请求的一页引用集合，用于承载“工作区请求列表”这一业务对象。
- 输入：无额外参数。
- 输出：`{ type: 'collection', data: { items: [{ ref, text }] } }`，每个 `ref` 都指向一个 `api` 对象。
- 分页：材料未给出上游游标或分页参数证据，因此不生成 `links.next` / `links.prev`，不伪造分页。

## 上游工具与中间转换

| 业务能力 | 网关别名 | 上游 MCP 工具 | 上游参数 |
| --- | --- | --- | --- |
| 搜索、`collection=current` | `kurlo_list_requests` | `list_requests` | `{}` |
| `api=<collection>/<request>` | `kurlo_get_request` | `get_request` | `{ "request": "<collection>/<request>" }` |

工具名和参数来自材料中 `apps/desktop/internal/api/agent_eval_test.go` 的调用证据：

- `list_requests` 无参数，结果文本中出现已保存请求名。
- `get_request` 使用 `{ "request": "Smoke/Ok" }` 读取单个请求。

必要的中间转换均在 `index.mjs` 内完成：

1. 统一读取 MCP `CallToolResult`：先检查 `isError`，再优先使用 `structuredContent`，否则尝试解析文本 JSON，最后保留原始文本。
2. `list_requests` 结果归一化为候选 `{ id, text }`：支持数组、`requests` / `items` / `results` / `entries` / `data` 包装、对象项及逐行文本。对象项优先取 `request`，否则组合 `collection` 与 `name` 得到 `<collection>/<request>`；无法形成合法请求标识的条目会被跳过，不伪造 ID。
3. 候选去重后生成完整 `api` ref；搜索结果在适配器内按 `query` 做不区分大小写过滤，并受 `recallLimit` 限制。
4. `get_request` 结果保留上游字段，并补充规范化 `request` 字段；不预取列表、不预取关联请求。
5. 上游错误转换为显式错误，不把错误响应包装成业务对象。

## 部署

- 上游是 Kurlo 本地 CLI 的 MCP stdio 服务，启动方式为 `kurlo mcp`。`gateway.yaml` 中两个原生工具各自绑定一个私有 MCP 源，均使用 `command: kurlo`、`args: ["mcp"]`，没有使用未在材料中出现的 npm 包或远端 HTTP 地址。
- 需要先从 `stormhop/kurlo` 仓库构建或安装 `kurlo` 可执行文件，并确保它在网关进程的 `PATH` 中。仓库中对应命令入口为 `apps/desktop/cmd/kurlo`；在对应 Go 模块根目录可执行类似 `go build -o kurlo ./cmd/kurlo` 的构建命令，再把生成的 `kurlo` 放入 `PATH`。
- Kurlo CLI 的 `kurlo mcp [workspace]` 可接受可选工作区参数。本包默认按 CLI 的默认工作区解析运行；如果部署环境需要固定到某个工作区，应在部署层按 Kurlo 的实际参数规则调整 `gateway.yaml` 的 `args`，并确保启动用户可读取该工作区。
- 网关当前工作目录、Kurlo 默认工作区以及目标工作区的对应关系会影响 `collection=current` 的结果，部署时应确认该默认工作区。

## 凭据要求

- 本包不包含任何实际凭据、令牌或密钥；`gateway.yaml` 也没有 `Authorization` 或 env 密钥占位。
- 上游是本地 stdio 进程，读取的是 Kurlo 本地工作区中已保存的请求，不依赖本适配器另行配置远程凭据。
- 如果目标 Kurlo 工作区本身需要应用登录、解锁或解密，或当前用户没有工作区读取权限，上游会返回错误；需先在 Kurlo 侧完成解锁和授权。

## 未实测与限制

- 本适配器未在当前环境连接真实 Kurlo 二进制实测，无法验证 `kurlo mcp` 在目标机器上的具体启动参数默认值。
- 材料节选没有提供外部 MCP 的 `tools/list` 或完整工具 Schema；`list_requests` / `get_request` 的名称和参数依据仓库测试代码中的调用证据。如果目标 Kurlo 版本的外部 MCP 工具注册名不同，需要同步修改 `gateway.yaml` 的 `tool` 与 `index.mjs` 中的调用别名。
- `list_requests` 的真实返回格式未在材料中给出；解析器覆盖结构化内容和常见逐行文本。若实际格式无法解析，会返回 `UPSTREAM_PARSE_ERROR`，而不是生成不可解析的引用。
- 材料未提供 `model`、`user` 的只读 MCP 工具证据，因此未声明这两类对象，避免猜测接口。
- `collection=current` 仅按单页返回，不声明分页链接，因为材料没有上游分页契约。
