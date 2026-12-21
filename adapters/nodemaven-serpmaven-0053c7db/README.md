# nodemaven-serpmaven-0053c7db

## 定位

本适配器把上游 `nodemaven/serpmaven`（版本证据为 `0.2.10`）暴露的只读 MCP 工具 `google_search` 转换为两类业务能力：

- 搜索：输入查询词，返回 Google 自然结果候选。
- 对象读取：按 `search-result` 引用读取一条指定结果。

上游 MCP 只注册了 `google_search` 一个工具。证据中没有用于读取 API 定义或工作流的 MCP 工具，因此本包不声明 `api`、`workflow` 对象，也不把命令行其他子命令或 HTTP 服务冒充为 MCP 能力。

## 业务输入

### 搜索

调用搜索运行时，业务输入为：

- `query`：必填，非空字符串，用户要检索的内容。
- `recallLimit`：可选，期望召回的结果条数。适配器将其限制在 1 到 30；未提供或非数字时按 10 处理。
- `signal`：可选，取消信号。取消后搜索返回失败结果。

搜索不要求调用者先提供内部 ID、分页游标或会话状态。

### 对象读取

对象类型：`search-result`。

地址格式：

```text
nodemaven-serpmaven-0053c7db@search-result?q=<urlencoded-query>&p=<position>
```

- `q`：产生结果的查询词，使用 URL 百分号编码。
- `p`：该查询结果中的跨页连续序号，从 1 开始，最大 30。

示例：

```text
nodemaven-serpmaven-0053c7db@search-result?q=model%20context%20protocol&p=1
```

该地址可直接冷启动读取，不依赖之前的搜索、工具列表或会话。适配器会重新执行查询并取回对应序号；若上游当前未返回该序号，则抛出 `OBJECT_NOT_FOUND`；地址格式不合法时抛出 `OBJECT_INVALID_REF`。

## 业务输出

### 搜索

成功：

```json
{
  "ok": true,
  "latencyMs": 1234,
  "results": [
    {
      "ref": "nodemaven-serpmaven-0053c7db@search-result?q=...&p=1",
      "text": "#1 | 标题 | 链接 | 摘要"
    }
  ]
}
```

每个候选的 `text` 为单行文本，包含序号、标题、链接或站点、摘要；换行会被折叠，避免拆成多个候选。候选的 `ref` 可直接交给对象读取。

失败：

```json
{
  "ok": false,
  "latencyMs": 1234,
  "error": {
    "kind": "api",
    "message": "失败原因"
  }
}
```

### 对象读取

返回：

```json
{
  "type": "search-result",
  "data": {
    "query": "model context protocol",
    "position": 1,
    "title": "结果标题",
    "link": "https://example.com/result",
    "snippet": "结果摘要",
    "site": "example.com"
  }
}
```

`title`、`link`、`snippet`、`site` 仅在上游实际返回且为非空字符串时出现；`query` 与 `position` 始终存在。对象不预取链接目标或其他结果。

## 上游工具与必要转换

上游 MCP 工具：`google_search`。

上游输入 Schema 包含：

- `query`：必填查询词。
- `pages`：可选，1 到 3 页，每页约 10 条结果。
- `hl`：可选界面语言。
- `gl`：可选国家代码。
- `links`：可选，每页解析完整链接的前若干条结果，默认 5。

本适配器仅使用 `query` 与 `pages`：

- 搜索运行时根据 `recallLimit` 计算页数：`ceil(recallLimit / 10)`，最高 3 页；召回上限裁到 30 条。
- 对象读取根据结果序号计算页数：`ceil(position / 10)`，最高 3 页。
- 未显式传递 `hl`、`gl` 和 `links`，使用上游 MCP 服务自身默认值；因此引用中不保存语言或国家参数。
- 上游 `google_search` 的文本内容是一个 JSON 对象，适配器解析其中 `results` 数组，并使用 `position`、`title`、`link`、`snippet`、`site` 字段。
- 上游对无结果且存在错误时返回 `isError`；适配器将其转为读取失败或搜索失败，不把错误文本当作搜索结果。

## 部署

1. 在网关主机安装上游 0.2.10，使 `serpmaven` 命令可执行。
2. 执行 `serpmaven install` 安装其浏览器；Linux 无桌面环境还需提供虚拟显示（上游提示使用 `xvfb-run`）。
3. 网关配置使用 `gateway.yaml` 中的启动方式：

   ```text
   serpmaven mcp --nodemaven --country us
   ```

4. 为上述进程提供 NodeMaven 代理凭据环境变量 `NODEMAVEN_LOGIN` 与 `NODEMAVEN_PASSWORD`。`gateway.yaml` 只使用 `env:NAME` 占位，不包含实际凭据。
5. 上游首次搜索可能先预热出口，耗时可达数分钟；来源超时设为 600000 毫秒。

## 凭据与条件

- 当前部署选择 NodeMaven 代理模式，必须配置 NodeMaven 代理用户名和密码；也可将国家 `us` 调整为实际需要的代理国家。
- 上游还支持 `--nodemaven-demo`（需要 NodeMaven API Key）和 `--no-proxy` 等方式。证据未证明无凭据直连能稳定获得 Google 结果，因此本包不宣称存在必定成功的无凭据示例。
- 上游服务还需要可用浏览器及显示环境。缺失时上游返回启动或安装错误，适配器以 API 失败报告。

## 未实测情况

本包依据仓库节选中的 MCP 服务实现、工具 Schema、命令帮助、MCP 文档注释和启动示例编写。未在真实网关中连接上游执行在线搜索，未验证具体代理凭据、网络出口、浏览器下载、虚拟显示、Google 实际排名稳定性或首次预热耗时；示例引用中的查询和序号只有在部署环境成功执行对应搜索并返回该序号时才可读取。
