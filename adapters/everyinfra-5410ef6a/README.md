# everyinfra-5410ef6a

EveryInfra 单源适配器。平台侧 name 为 `everyinfra-5410ef6a`，业务对象类型与上游工具名分开；只通过 `ctx.mcp.call` 以只读方式访问 `https://api.everyinfra.com/mcp`。

## 一、业务输入

### 1. 对象读取 `resolve(address)`

| 对象 type | 地址格式 | 说明 |
| --- | --- | --- |
| `api` | `everyinfra-5410ef6a@api=<platform>/<action>` | 读取 EveryInfra 能力目录中的一个接口条目，不是执行该接口。 |
| `transcript` | `everyinfra-5410ef6a@transcript=<platform>:<URL 编码后的完整 URL>` | 读取指定公开视频或帖子的平台原生日语字幕/转写。 |

`transcript` 支持并有上游证据的平台上动作映射如下：

| platform | 上游 action |
| --- | --- |
| `youtube` | `transcript` |
| `tiktok` | `transcript` |
| `douyin` | `transcript` |
| `bilibili` | `subtitles` |
| `twitter` | `video_transcript` |
| `reddit` | `post_transcript` |
| `facebook` | `post_transcript` |
| `linkedin` | `transcript` |
| `youku` | `transcript` |

调用者只给出平台和完整 URL，不需要先查 action。URL 需进行 `encodeURIComponent`；适配器负责解码、校验平台、映射动作并传入 `params.url`。

示例：

- `everyinfra-5410ef6a@api=xiaohongshu/search`
- `everyinfra-5410ef6a@api=youtube/transcript`
- `everyinfra-5410ef6a@transcript=youtube:https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Dk8MffCphXJY`

示例可直接冷启动读取，但调用上游业务工具需要有效凭据；没有凭据时应配置后再试，不能把工具错误当作对象。

### 2. 搜索能力 `engine.runtime.search(query, options, ctx)`

- 输入：`query` 为平台、动作或用途关键词，例如 `YouTube 视频字幕`、`xiaohongshu search`、`Amazon product`。
- `options.recallLimit`：可选召回数，适配器限制在 1 到 20，默认 10。
- 搜索范围：EveryInfra 能力目录；在本地按关键词匹配 `platform`、`action`、`description`，不调用付费数据接口。
- 输出：单行文本候选，返回 `{ ref, text }`，其中 `ref` 均为可再次冷启动读取的 `api` 地址。
- 失败：返回 `{ ok:false, latencyMs, error:{ kind:"api", message } }`。

搜索运行时身份：

- `engine.group = "gateway.search"`
- `engine.name = "everyinfra-5410ef6a"`
- `engine.id = "gateway.search:everyinfra-5410ef6a"`
- `manifest.search_engines[0].id` 与 `engine.id` 完全一致。

## 二、业务输出

### `api`

```json
{
  "type": "api",
  "data": {
    "platform": "xiaohongshu",
    "action": "search",
    "description": "目录中的能力说明"
  }
}
```

`data` 保留目录条目的原有字段，并确保 `platform`、`action`、`description` 存在。目录中找不到精确匹配时抛出 `OBJECT_NOT_FOUND`。

### `transcript`

```json
{
  "type": "transcript",
  "data": {
    "platform": "youtube",
    "url": "https://www.youtube.com/watch?v=k8MffCphXJY",
    "result": {}
  }
}
```

`result` 为上游字幕转写载荷的原样内容；若上游先返回异步任务，则适配器轮询完成后放入最终载荷。上游失败按错误码抛出，不伪造字幕文本。

### 错误码

- `OBJECT_INVALID_REF`：地址格式错误、未知平台、URL 编码无效或 URL 不是 http(s)。
- `OBJECT_NOT_FOUND`：能力目录中没有该 `platform/action`，或上游明确返回未找到。
- `OBJECT_AUTH_REQUIRED`：上游错误文本包含未授权、API Key、凭据、Bearer、Token 等认证失败信号。
- `UPSTREAM_ERROR`：上游工具错误、响应不可解析、目录结构异常、异步任务失败或轮询超时。

## 三、上游工具与中间转换

适配器只绑定三个私有上游工具，不把上游工具逐个暴露成业务能力：

1. **`everyinfra_list_capabilities`**
   - 用于 `api` 对象读取和目录搜索。
   - 调用参数为 `{}`。
   - 转换：从 `structuredContent` 或首个文本 JSON 解析载荷；读取 `capabilities` 数组，或读取 `platforms[].actions / platforms[].capabilities` 扁平化；将条目规范化为 `platform`、`action`、`description`；校验平台与动作标识、按 `platform/action` 去重。
   - 不预取接口执行结果，也不因为搜索命中就执行接口。

2. **`everyinfra_call_api`**
   - 用于 `transcript` 读取。
   - 转换：把业务地址中的平台映射为对应 action，构造 `{ platform, action, params: { url } }`；解析 MCP 结果并在异步任务未完成时进入轮询。

3. **`everyinfra_get_job`**
   - 仅在 `everyinfra_call_api` 返回 `job_id` 且状态为空或属于 `queued/pending/running/in_progress/processing` 时使用。
   - 转换：以 `{ job_id }` 轮询，最多 20 次、每次间隔 1.5 秒；状态为 `failed/cancelled/canceled/expired/error` 时抛错，完成后返回最终载荷。

所有跨对象组合、筛选、分析、导出均由 Agent 在 Python 中根据返回的 `ref` 与数据自行完成；适配器不预取其他对象、不自动调用日志、评论或额外分页接口。

## 四、未实现的能力及原因

提供材料能确认对象清单中提到 `video`、`model`、`search-result`，但没有给出这些对象对应的稳定地址、MCP 输入 Schema 或可验证响应结构，因此未猜测实现，也未生成伪造示例：

- `video`：材料只泛称 YouTube 搜索、视频详情等能力，没有给出可直接调用的 MCP 动作参数与响应字段。
- `model`：材料只提到 EveryInfra 的 AI/聊天相关 HTTP 入口，当前绑定的 `/mcp` 工具契约不足以确认模型对象的定位方式。
- `search-result`：材料确认存在 `everyinfra_search` 工具名和 REST 搜索请求形状，但未提供 MCP `everyinfra_search` 的输入 Schema，无法确定应传 `q`、`params.q` 还是其他字段，因此没有绑定该工具。

同样，`everyinfra_get_account`、`everyinfra_get_topup_link`、`everyinfra_chat` 等不属于本次业务对象范围，未绑定。

## 五、部署与凭据

1. 将本扩展包四文件放入 ASG 扩展目录，保持 `entry` 为 `index.mjs`。
2. 将 `gateway.yaml` 片段合并到网关配置，确保三个 `mcp_sources` 均被声明且仅通过 `everyinfra-5410ef6a` 扩展暴露。
3. 运行环境需要出站 HTTPS 访问 `https://api.everyinfra.com/mcp`。
4. `gateway.yaml` 中的 Authorization 使用整值占位 `env:EVERYINFRA_AUTHORIZATION`。部署时设置环境变量 `EVERYINFRA_AUTHORIZATION` 为完整认证头值，例如 `Bearer <你的 EveryInfra API Key>`；不提交真实凭据到仓库或扩展包。
5. EveryInfra API Key 在 `https://everyinfra.com/app` 创建，新 Key 通常以 `ei_` 开头。上游服务说明列出工具不需要 Key，但调用返回数据的业务工具需要 Key；本适配器不提供凭据，也不会回退到无凭据读取业务数据。

## 六、未实测情况

- 本次编写环境未连接真实 EveryInfra MCP，也未使用真实 API Key；两个对象示例和搜索能力均未进行线上实读验证。
- MCP 输入参数名依据仓库中 `everyinfra_call_api` 的 REST 请求体、`everyinfra_list_capabilities` 与 `everyinfra_get_job` 工具名及平台动作表实现；实际 MCP Schema 若与证据中的字段命名不同，需要以线上 `tools/list` 为准调整。
- 能力目录响应按仓库徽章所体现的 `capabilities` 数组，以及可能的 `platforms[].actions` 结构解析；其他目录包装形状未实测。
- 异步任务轮询假设 `everyinfra_get_job` 接受 `{ job_id }`；若上游 `everyinfra_call_api` 已同步返回最终结果，则不会触发轮询。
- 目录搜索为本地关键词匹配，不保证语义召回；不做付费搜索、不下载正文、不读取字幕之外的其他对象。
