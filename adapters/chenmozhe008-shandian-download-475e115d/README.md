# 闪电全能下载任务适配器

适配器 ID：`chenmozhe008-shandian-download-475e115d`

本适配器只使用闪电全能下载上游 MCP 中已查证为只读的 `list_downloads` 工具，提供下载任务列表读取与任务搜索。不调用 `add_download`、`pause_download`、`resume_download` 等写操作工具。

## 业务对象

声明对象类型：`downloads`

地址格式：

- `chenmozhe008-shandian-download-475e115d@downloads=all`
  - 读取全部可查询的下载任务，调用上游时固定传 `include_done: true` 和 `target: "local"`。
  - 返回 `data.target`、`data.count`、`data.items`。
  - 每条任务记录包含可直接冷启动读取的 `ref`，以及 `id`、`name`、`status`、`target`、`downloaded_bytes`、`total_bytes`、`speed_bytes_per_second`、`text`。
- `chenmozhe008-shandian-download-475e115d@downloads=id:<URL 编码的任务 ID>`
  - 先读取 `list_downloads`，再按任务 ID 精确筛选，不依赖之前的搜索结果或会话状态。
  - 找不到时抛出 `OBJECT_NOT_FOUND`。

可解析示例：`chenmozhe008-shandian-download-475e115d@downloads=all`。

当前 `list_downloads` 返回完整任务列表，无上游分页参数，因此不生成 `links.next` 或 `links.prev`。任务记录内的 `ref` 是稳定引用，不是预取的关联对象。

## 搜索能力

提供 `provides: ["search"]`，搜索引擎：

- `engine.group`：`gateway.search`
- `engine.name`：`chenmozhe008-shandian-download-475e115d`
- `engine.id`：`gateway.search:chenmozhe008-shandian-download-475e115d`

搜索输入：

- `query`：按任务 `id`、名称、状态、下载位置做不区分大小写的包含匹配。

搜索输出：

- 成功时返回 `{ ok: true, latencyMs, results }`，每个结果包含完整可解析 `ref` 和单行文本 `text`。
- 上游调用失败或返回错误时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 结果数量受 `options.recallLimit` 限制，未提供时默认 20，最大 100。

## 上游工具与转换

上游工具：`list_downloads`

输入参数：

```json
{
  "include_done": true,
  "target": "local"
}
```

上游证据中的输出形状是 `{"target":"local","tasks":[...]}`，任务字段包括 `id`、`name`、`status`、`target`、`downloaded_bytes`、`total_bytes`、`speed_bytes_per_second`。

适配器完成以下转换：

1. 从 MCP 工具结果的 `structuredContent` 或 `content[0].text` 解析 JSON。
2. 校验响应中存在 `tasks` 数组，任务记录必须有非空字符串 `id`。
3. 将任务 ID 编码到 `downloads=id:<编码>` 地址中。
4. 为搜索结果生成 `adapterId@downloads=id:<编码>` 引用。
5. 将上游鉴权、本地应用未运行或连接失败映射为带 code 的错误，搜索运行时同时转换为 `ok: false`。

本适配器没有使用任何未在证据中出现的上游工具、参数或内部标识接口。

## 部署与运行条件

`gateway.yaml` 中的 MCP 绑定使用：

```yaml
transport:
  type: stdio
  command: "闪电全能下载.exe"
  args: ["--mcp"]
```

上游证据表明入口是安装后的 `闪电全能下载.exe --mcp`，由该进程通过本地网关访问运行中的闪电全能下载。`command` 使用可执行文件名，因此部署环境的 `PATH` 必须能找到该程序；如果 Windows 安装目录未加入 `PATH`，请把 `command` 改成该机器上安装目录内的可执行文件绝对路径。

需要满足：

- 运行在提供了该 Windows 客户端的机器上。
- 闪电全能下载客户端已经安装并启动。
- 上游本地 MCP 网关端口可访问，且本地应用自身的令牌文件存在并有效。
- `gateway.yaml` 将该工具绑定为 `adapter_only: true`，不直接向普通调用者暴露写操作。

本适配器不配置任何实际凭据。`X-Api-Token` 类本地鉴权由运行中的闪电全能下载客户端自行管理；适配器只通过上游 stdio MCP 进程读取结果。

## 未覆盖内容与未实测说明

仓库元数据列出了 `video`、`audio`、`document`、`movie` 等媒体类型，但本次可查证的上游 MCP 只暴露下载任务管理工具；`list_downloads` 的返回字段不含内容类型、协议、保存目录或分类，无法在不猜测的情况下稳定区分这些类型。因此本适配器没有声明这些媒体对象，也没有伪造任务 ID 或空壳对象。

本适配器未在真实 Windows 安装和运行中的闪电全能下载客户端上实测。实际状态值、错误文本和本地 MCP 进程路径以部署环境为准。若上游应用返回结构与本说明中的 `tasks` 形状不一致，适配器会返回 `UPSTREAM_INVALID_RESPONSE` 或搜索 `ok: false`，不会静默编造任务数据。
