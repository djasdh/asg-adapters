# drawever-4ac9abce

Drawever 的只读 ASG 适配器。适配器身份是 `drawever-4ac9abce`，上游平台是 Drawever；适配器 ID 不复用平台名称。

## 提供的业务能力

本适配器只暴露上游可验证的只读能力，不把 Drawever 的生成工具逐个包装成业务对象。

### 1. 音色对象 `voice`

- 业务输入：`drawever-4ac9abce@voice=<voice_id>`，其中 `<voice_id>` 是 Drawever 文本转语音工具使用的音色 ID，按 URL 编码后可放入地址。
- 业务输出：`{ type: "voice", data: { id } }`。
- 上游工具：`list_voices`。
- 中间转换：
  1. 从地址中解码 `voice_id`。
  2. 调用 `list_voices`，传入 `{ "search": voice_id }`，让上游按子串筛选。
  3. 解析返回文本中的音色列表。
  4. 仅当列表中存在与 `voice_id` 完全相等的项时返回对象；否则抛出 `OBJECT_NOT_FOUND`。
- 示例：`drawever-4ac9abce@voice=English_expressive_narrator`。该音色来自上游工具说明和目录，不需要凭据即可读取。
- 说明：上游只返回音色 ID 文本，没有结构化语言、性别或试听地址字段，因此本适配器不推断或伪造这些字段。

### 2. 账户对象 `account`

- 业务输入：`drawever-4ac9abce@account=me`。
- 业务输出：`{ type: "account", data: { credits } }`。
- 上游工具：`get_credits`。
- 中间转换：优先读取上游结果的 `structuredContent.credits`；若缺失，则从文本 `N credits left...` 中解析数字。
- 凭据要求：需要环境变量 `DRAWEVER_API_KEY`。上游说明该 Key 形如 `dw_...`，并且只对已购买点数的账户有效。缺少 Key、Key 无效或账户未购买点数时，适配器将上游错误映射为 `OBJECT_AUTH_REQUIRED`。
- 示例：`drawever-4ac9abce@account=me`。该示例在具备有效凭据时可读取；没有凭据时会返回鉴权错误，不会返回空壳数据。

### 3. 搜索能力

- 搜索运行时身份：`group = "gateway.search"`，`name = "drawever-4ac9abce"`，`id = "gateway.search:drawever-4ac9abce"`，与 manifest 的 `search_engines[].id` 一致。
- 业务输入：查询字符串，例如 `Chinese`、`female`、`narrator`；多个词按空格分隔时要求全部命中音色 ID。
- 业务输出：候选列表，每项包含可解析的 `ref`（指向 `voice` 对象）和单行 `text`。
- 上游工具：`list_voices`，调用时不传筛选参数以取得完整音色目录，再在适配器内按查询词筛选。
- 错误处理：上游调用失败时返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 公开性：`list_voices` 在 Drawever MCP 服务中不要求 API Key，是无需凭据即可读取的公开动态数据。

## 未提供的对象及原因

- `anime`、`image`、`video`：Drawever 对应的 `photo_to_anime`、`text_to_image`、`image_to_video` 等是生成型工具，会消耗账户点数、产生副作用并向本地磁盘写文件，不属于只读访问；适配器不绑定也不调用这些工具。
- `job` / 生成结果对象：上游只提供 `get_job`，没有任务列表或搜索工具。任务 ID 必须由生成工具返回，材料中没有可直接读取的真实任务 ID，因此无法提供符合契约、可直接读取的示例，不伪造 ID 或空壳对象。
- `get_job` 虽可读取任务状态，但会保存结果文件，且无法在不生成任务的前提下冷启动枚举，故不纳入本适配器。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入网关扩展目录。
2. `gateway.yaml` 使用 npm 包 `drawever@0.1.1`，通过 `npx -y drawever@0.1.1 mcp` 启动 stdio MCP 服务。需要 Node.js 18 或更高版本。
3. `drawever_list_voices` 和 `drawever_get_credits` 各自绑定一个原生 MCP 工具，均为 `adapter_only: true`，只允许适配器调用。
4. 为 `drawever_get_credits` 提供 `DRAWEVER_API_KEY` 环境变量。`gateway.yaml` 中只使用 `env:DRAWEVER_API_KEY` 占位符，不写入实际密钥。仅使用公开音色目录时可以不提供该变量。
5. 部署前确保网关能够解析 `DRAWEVER_API_KEY` 占位符并注入子进程环境；若只读公开音色，可以不配置该变量。

## 上游工具与参数

| 适配器用途 | 网关 source 键 | 上游工具 | 参数 |
| --- | --- | --- | --- |
| 列举/检索音色、读取指定音色 | `drawever_list_voices` | `list_voices` | 空对象或 `{ "search": "<voice_id>" }` |
| 读取账户点数 | `drawever_get_credits` | `get_credits` | 空对象 |

`list_voices` 返回纯文本，格式为音色数量行、若干音色 ID 行、空行和语言提示行。适配器只解析到空行或语言提示行为止。`get_credits` 返回文本和 `structuredContent.credits`。

## 凭据要求

- `voice` 对象与搜索能力：无需凭据。
- `account` 对象：需要有效的 `DRAWEVER_API_KEY`，且账户已购买点数；缺失或无效凭据映射为 `OBJECT_AUTH_REQUIRED`。
- 不包含任何实际凭据、示例密钥或登录会话文件。

## 未实测情况

- 未在真实网关或真实 Drawever MCP 服务上执行联网调用；实现依据所给 `drawever` 0.1.1 源码、`server.json` 和 README。
- 音色文本解析依据 `src/mcp.js` 中 `listVoices` 的输出格式实现，未对全部 300+ 音色做逐一联网验证。
- `get_credits` 的成功响应与鉴权错误映射依据 `src/mcp.js`、`src/api.js` 和 `src/config.js` 实现；没有可用 API Key 做成功路径实测。
- 生成类工具、`get_job`、文件保存和点数扣减均未调用、未实测，也未对外暴露。
- 搜索运行时的取消信号通过 `ctx.mcp.call` 的第三个参数 `{ signal }` 尽力传递；若网关实现不支持第三参数，仍可完成调用，但取消依赖网关自身行为。
