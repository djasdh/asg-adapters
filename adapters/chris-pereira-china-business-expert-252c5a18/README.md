# Chris Pereira 中国商业专家资料适配器

## 适配器身份与范围

- 适配器 ID：`chris-pereira-china-business-expert-252c5a18`
- 上游 MCP：`https://www.impact5r.com/agents/mcp`，公开、只读、无需凭据。
- 对外业务对象：`profile`（人物资料）、`quote`（公开引语）、`coverage`（媒体报道）。
- 对外业务搜索：`gateway.search:chris-pereira-china-business-expert-252c5a18`，同时检索引语与媒体报道。
- 上游写工具 `send_inquiry` 不在适配范围内，网关不绑定、不暴露，避免通过本适配器发送咨询或演讲邀请。

## 业务输入与输出

### 1. 读取人物资料 `profile`

- 业务输入：人物标识，当前上游只提供一位人物，地址为  
  `chris-pereira-china-business-expert-252c5a18@profile=chris-pereira`
- 输出：`{ type: "profile", data }`，`data` 为上游 `get_profile` 返回的完整资料对象，包括简介、头衔、建议署名、书籍、可评论话题、语言、演讲话题与形式、媒体照片和联系途径。
- 定位不依赖搜索、会话或工具列表，可直接冷启动读取。

### 2. 读取一条引语 `quote`

- 业务输入：地址  
  `chris-pereira-china-business-expert-252c5a18@quote=<URL编码查询词或空>:<序号>`
- 示例：`chris-pereira-china-business-expert-252c5a18@quote=trust:0`
- 空查询表示上游文档规定的“最新引语”，例如 `quote=:0`。
- 输出：`{ type: "quote", data }`，`data` 为上游该次排序结果中指定序号的引语记录，并额外带有同值 `ref` 字段，便于再次定位。
- 序号范围为 `0` 到 `49`，与上游 `search_quotes` 的 `limit` 上限一致。

### 3. 读取一条媒体报道 `coverage`

- 业务输入：地址  
  `chris-pereira-china-business-expert-252c5a18@coverage=<URL编码查询词或空>:<序号>`
- 示例：`chris-pereira-china-business-expert-252c5a18@coverage=tariffs:0`
- 空查询表示上游文档规定的“最新报道”，例如 `coverage=:0`。
- 输出：`{ type: "coverage", data }`，`data` 为上游该次排序结果中指定序号的报道记录，并额外带有同值 `ref` 字段。
- 序号范围为 `0` 到 `49`。

### 4. 业务搜索

- 业务输入：`query`（可为空）与 `options.recallLimit`（默认 10，限制在 1 至 50）。
- 行为：分别以同一查询调用上游 `search_quotes` 和 `search_coverage`，将两组候选交替合并后截取到召回数量。
- 输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`；每条候选是一行文本，含类型、标题或引语正文、日期、媒体等摘要信息，`ref` 可直接交给对象读取。
- 失败输出：`{ ok: false, latencyMs, error: { kind: "api", message } }`。
- `requiresQuery` 为 `false`，空查询可获得最新引语与最新报道。

## 上游工具与中间转换

| 上游工具 | 用途 | 绑定键 |
|---|---|---|
| `get_profile` | 读取唯一人物资料 | `chris_pereira_profile` |
| `search_quotes` | 按关键词取引语排序列表；空查询取最新 | `chris_pereira_quotes` |
| `search_coverage` | 按关键词取媒体报道排序列表；空查询取最新 | `chris_pereira_coverage` |

必要的中间转换：

1. 上游未文档化引语和报道的稳定唯一 ID，因此适配器不以猜测的 ID 作为地址，而是把“规范化查询词 + 该查询下的排序序号”编码为 `ref`。这仍是可冷启动读取的地址：解析后重新调用同一上游搜索并取同序号记录。
2. 查询词先去除首尾空白并截断到 200 个字符；写入 `ref` 时使用 `encodeURIComponent`，读取时解码。冒号保留为查询词与序号的分隔符，因此查询词自身不会造成歧义。
3. 读取第 `i` 条时，以 `limit = i + 1` 调用上游，再取返回数组的第 `i` 项；返回不足时抛出 `OBJECT_NOT_FOUND`，不会擅取其他项。
4. 上游 MCP 结果优先读取 `structuredContent`，否则解析 `content[0].text` 中的 JSON；`isError` 或 JSON 解析失败均按错误处理。
5. 不预取关联对象，不生成 `links`；搜索候选的 `ref` 是调用者选择具体引语或报道的唯一入口。

## 错误与边界

- `OBJECT_INVALID_REF`：地址格式、序号或 URL 编码无效。
- `OBJECT_NOT_FOUND`：人物标识不对，或指定查询下不存在该序号。
- `OBJECT_UPSTREAM_ERROR`：上游工具返回 `isError`。
- 其他上游响应缺字段、非 JSON、网络错误或超时，会抛出异常；搜索运行时统一转为 `{ ok: false, error: { kind: "api", message } }`。
- 上游服务自身缓存数据约一小时；查询排序变化后，同一“查询 + 序号”地址可能指向不同记录，这是上游不提供稳定 ID 所导致的固有限制。

## 部署与凭据

- 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 按平台要求部署；入口为 `index.mjs`。
- `gateway.yaml` 为三个只读原生工具分别建立私有 `adapter_only` HTTP 传输实例，地址均为 `https://www.impact5r.com/agents/mcp`，每个实例超时 30 秒；扩展键与适配器 ID 完全一致。
- 不需要 `npx`、npm 包或本地进程。
- 不需要任何凭据、API Key、Cookie 或登录；`gateway.yaml` 中没有密钥环境变量。
- 运行环境需要能够访问 `https://www.impact5r.com`。

## 未实测情况

- 本适配器未在真实网关上连接线上上游执行端到端测试；实现依据所给服务器代码、工具描述和 README。
- 示例 `quote=trust:0` 和 `coverage=tariffs:0` 依据上游文档明确列出的查询关键词构造；若线上数据中该关键词暂无结果或排序为空，读取会返回 `OBJECT_NOT_FOUND`，此时应以搜索返回的实际 `ref` 为准。
- 上游报道记录的具体链接字段名未在节选中明确给出，因此候选摘要只使用文档确认的 `title`、`outlet`、`date`、`summary` 字段；读取对象时完整保留上游记录，不猜测或改写其链接字段。
