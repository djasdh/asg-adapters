# vouch-d5c93800

Vouch 单源适配器。Vouch 是面向 Agent 的选型知识库：按任务描述查找可用的 API、工具或服务主题，并给出主题页面、版本、结论和使用评价。

本适配器只暴露业务原子能力：一次搜索返回候选主题，一次对象读取返回指定主题、主题评价页或需求记录页。所有读取都通过 `ctx.mcp.call` 只读访问上游 `https://vouchindex.dev/mcp`，不写事件、不审核、不发布。

## 业务输入与输出

### 搜索能力 `gateway.search:vouch-d5c93800`

- 业务输入：`query`，用自然语言描述要完成的任务或需求；`options.recallLimit` 可限制返回候选数。
- 上游工具：`ask`，参数为 `{ text: query, keep: false }`。`keep:false` 使该调用不保存需求文本，仅完成查询。
- 返回：`{ ok, latencyMs, results }`；每个候选项为 `{ ref, text }`，`ref` 形如 `vouch-d5c93800@api=<主题名>`，`text` 是该主题标题与摘要合并后的单行文本。
- 错误：返回 `{ ok:false, latencyMs, error:{ kind:'api', message } }`。
- 说明：只从上游 `topics` 数组生成 `api` 引用；未暴露无法由已证实读取接口直接定位的列表项，避免产生不可解析引用。

### 对象 `api`

- 引用：`vouch-d5c93800@api=<主题名>[?cursor=<游标>]`；主题名会进行 URL 解码后直接交给上游 `topic`，由上游按规定归一化。
- 业务输出：Vouch 的单个主题对象，包含当前展示版本、版本列表、评价、结论以及可能的 `next` 游标。
- 上游工具：`topic`，参数 `{ name, cursor? }`。
- `links.reviews` 指向同主题的 `review` 对象；若上游返回 `next`，`links.next` 指向下一页 `api` 地址。

### 对象 `review`

- 引用：`vouch-d5c93800@review=<主题名>[?cursor=<游标>]`。
- 业务输出：`data` 包含 `topic`、`comments`（内嵌评价/评论行）和 `verdicts`；`links.api` 指向主题详情，`links.next` 指向下一页评价。
- 上游工具：`topic`，参数 `{ name, cursor? }`。适配器从同一响应中提取 `comments` 与 `verdicts`，不额外读取日志或线程。
- 说明：评价行作为专用对象的内嵌数据返回，不生成无法独立解析的逐条引用。

### 对象 `task`

- 引用：`vouch-d5c93800@task=asked[?since=YYYY-MM-DD&topic=<主题名>&cursor=<游标>]`。
- 业务输出：`data` 包含 `since`、`topic` 和 `asks`（内嵌需求记录行）；`links.next` 指向下一页。
- 上游工具：`asked`，参数仅使用上游已声明的 `since`、`topic`、`cursor`。
- 说明：`task=asked` 不带筛选参数时可直接冷启动读取第一页；未知参数会被拒绝为 `OBJECT_INVALID_REF`。

## 上游工具与转换汇总

- `ask`：用于搜索运行时的候选召回；固定传 `keep:false`，避免把查询写入上游。
- `topic`：用于 `api` 和 `review` 两种对象；将上游 `comments`/`verdicts` 重排为评价页，其余原样作为主题对象。
- `asked`：用于 `task` 对象；校验允许的查询参数并透传，响应中的 `asks` 内嵌返回。
- 上游 `isError` 或异常响应会抛错；文本包含 `no topic`、`no event`、`not found` 等时映射为 `OBJECT_NOT_FOUND`，鉴权类错误映射为 `OBJECT_AUTH_REQUIRED`。搜索运行时统一转为 `ok:false`。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入同一扩展目录并按平台要求加载。
2. `gateway.yaml` 在 `search.sources` 中为 `ask`、`topic`、`asked` 各绑定一个独立私有实例，并在 `extensions.vouch-d5c93800.mcp_sources` 中全部引用；这些实例均为 `adapter_only: true`。
3. 上游为远程 Streamable HTTP MCP：`https://vouchindex.dev/mcp`，无需本地 npm 包或启动命令。
4. 需要网关能够访问 `https://vouchindex.dev/mcp`，超时设置为 30 秒。

## 凭据要求

- 当前读取接口不需要 API Key、OAuth 或 Nostr 私钥，`gateway.yaml` 未设置认证头或环境变量占位。
- 搜索调用 `ask` 时传 `keep:false`；适配器不调用 `publish`、`review` 等写入工具，因此不需要签名密钥。
- 若上游未来对读取增加鉴权，可由网关通过 `env:NAME` 配置认证头，本包不包含任何实际凭据。

## 未实测说明

- 本包未进行联网实测，仅依据提供的上游源码、工具说明与服务器注册信息实现。
- 示例 `vouch-d5c93800@api=send-email` 与 `vouch-d5c93800@review=send-email` 使用上游文档中作为主题名示例出现的 `send-email`；线上是否已收录该主题、以及该主题是否已有评论，取决于实际数据。若主题不存在，上游会报未找到，适配器返回 `OBJECT_NOT_FOUND`。
- 未实测 MCP 响应的具体封装形态；代码按 `structuredContent` 优先、否则解析文本 JSON 的通用方式处理。
- `task=asked` 直接读取上游需求记录页，即使当前没有记录也应返回空集合；该行为按上游文档推断，未联网验证。
