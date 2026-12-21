# social2api-5e6c190a

本扩展包把 Social2API 的微信视频号内容查询暴露为业务能力。`social2api-5e6c190a` 是适配器身份，`Social2API` 是上游平台身份，`微信视频号` 是目标数据域，三者不混用。

## 业务能力

### 1. 搜索候选

搜索由 `gateway.search:social2api-5e6c190a` 提供，属于 `gateway.search` 组。

- 业务输入：`query`，必填，查询词，去除首尾空白后长度为 1 至 200 个字符。
- 召回参数：`options.recallLimit`，默认 5，按整数向下取整，适配器最多向上游取 20 条。
- 上游调用：`social_live`，参数为 `task: "channels"`、`params: { query, limit }`、`max_requests: 1`、`confirm_live: true`。
- 业务输出：成功时为 `{ ok: true, latencyMs, results }`。每个结果包含：
  - `ref`：可直接交给对象读取的频道候选地址。
  - `text`：该候选上游记录的紧凑 JSON 文本，单行，最长 500 字符，超出时以省略号截断。
- 搜索不替调用者选择第一条，所有返回行各自生成候选地址。
- 失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。

### 2. 读取单个频道候选

对象类型为 `channel`。一次读取只返回指定候选的原始记录。

- 地址格式：`social2api-5e6c190a@channel=query=<urlencoded>&limit=<n>&index=<n>`。
- `query`：原搜索查询词，经 URL 编码。
- `limit`：生成候选时向上游请求的数量，范围 1 至 20。
- `index`：候选在该次上游 `rows` 中的零基位置，必须小于 `limit`。
- 示例：`social2api-5e6c190a@channel=query=%E9%AA%91%E8%A1%8C&limit=1&index=0`，即查询“骑行”、请求 1 条、读取第 0 条。
- 中间转换：解析地址得到查询词、`limit` 和 `index`，使用同一组 `query` 与 `limit` 重新调用上游，再取 `rows[index]`。
- 业务输出：`{ type: "channel", data: <上游原始频道记录对象> }`。
- 该对象不生成 `links`，不预取其他对象或后续页。
- 候选地址不包含上游内部 ID，也不伪造 ID；它是对“同一查询的同一次结果集位置”的寻址。上游若调整结果顺序或内容，同一地址可能指向不同记录，甚至返回 `OBJECT_NOT_FOUND`。

## 上游工具与必要转换

只绑定一个原生工具 `social_live`，绑定名为 `social2api_channels_live`。搜索和对象读取都只通过 `ctx.mcp.call` 调用它，不把上游工具逐个暴露为业务能力，也不依赖先前的搜索、工具列表、会话或对话。

- 上游任务名固定为 `channels`。
- 请求参数沿用演示接口可见的 `query` 和 `limit` 形状。
- 每次调用显式要求 live 数据和请求上限 `max_requests: 1`，不调用会产生零上游请求但只返回合成数据的 `social_demo`。
- 响应优先读取 `structuredContent`；缺失时解析 `content` 中的文本为 JSON。
- 校验响应必须包含数组 `rows`，并且被读取的行是非空、非数组对象；校验失败抛出 `OBJECT_INVALID_RESPONSE`，不把错误文本当成频道对象。
- 上游 `isError` 或异常文本中涉及密钥、授权、请求上限、`confirm_live`、预算等条件时，归类为 `OBJECT_AUTH_REQUIRED`；其他上游失败归类为 `OBJECT_UPSTREAM_ERROR`。
- 地址格式错误、查询词无效、序号超出 `limit` 时抛出 `OBJECT_INVALID_REF`。
- 地址合法但当前结果集没有该序号时抛出 `OBJECT_NOT_FOUND`。

## 部署

1. 按上游 README 安装本地 MCP 服务：

   ```sh
   pipx install https://github.com/social2api-dev/social2api-mcp/releases/download/v0.1.0/social2api_local_mcp-0.1.0-py3-none-any.whl
   ```

2. 确认运行网关的进程能在 `PATH` 中找到 `social2api-mcp`。
3. 将本包的 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展加载位置，并按网关要求合并 `gateway.yaml` 片段。
4. 在真正启动网关时设置环境变量：
   - `SOCIAL2API_API_KEY`：上游要求的作用域密钥，只通过环境变量提供，不写入仓库或 YAML。
   - `SOCIAL2API_MAX_ATTEMPTS`：上游本地服务要求的操作者请求上限；本适配器每次只传 `max_requests: 1`，因此该值至少为 1。若设为 0 或未设置，上游会拒绝 live 调用。
5. `gateway.yaml` 中只使用 `env:SOCIAL2API_API_KEY` 占位；`gateway.yaml` 已将 `SOCIAL2API_MAX_ATTEMPTS` 固定为 `"1"`，与适配器实际请求的上限一致。

## 凭据与成本

- 本包没有无需凭据即可读取的微信视频号数据示例。`social_live` 的 `channels` 任务需要 `SOCIAL2API_API_KEY`，且调用者账户、密钥和钱包限制仍然适用。
- 每次成功的搜索或对象读取都会发起一次 live 上游调用，最多消耗 1 个请求预算，并可能消耗预付额度。
- 读取候选会重新执行该候选对应的查询，因此会产生与搜索相同的一次 live 调用成本。Agent 如需批量处理，应自行在 Python 中决定调用次数和去重策略。

## 未实测情况

- 本次交付没有实际运行上游服务，也没有可用凭据；示例地址尚未在真实账户上验证。
- 证据只明确给出 `channels` 是合法任务名，以及演示任务使用 `params.query`、`params.limit` 并返回 `rows`。本适配器据此将 `channels` 的请求参数实现为 `{ query, limit }`，并假定响应同样包含 `rows` 数组。
- 摘录没有给出 `channels` 返回行内部的字段名、数据类型、分页方式或单次查询所需的最少请求预算。本适配器不解释这些字段，只把每条行作为不透明对象返回，并固定每次最多 1 个请求；若上游实际需要更多请求，调用会失败并返回上游错误。
- 摘录没有给出稳定的频道 ID 或按 ID 直读接口，所以采用“查询条件加结果位置”的地址方案。该方案依赖上游在相同查询和相同 `limit` 下保持行顺序；若顺序变化，地址定位可能漂移。
- 部署前应使用真实密钥执行一次搜索，再读取返回的 `ref`，确认 `channels` 的参数、`rows` 结构、一次请求是否足够以及实际计费行为。
