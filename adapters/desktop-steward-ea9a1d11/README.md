# desktop-steward-ea9a1d11

Desktop Steward 的只读 ASG 适配器。上游是运行在用户 Mac 或 Windows 电脑上的 Desktop Steward MCP，远端中继地址为 `https://relay.desktopsteward.com/mcp`。适配器身份是 `desktop-steward-ea9a1d11`，与上游产品名 Desktop Steward 分开；网关 `extensions` 键、manifest `id` 和所有对象地址前缀均使用该适配器身份。

本适配器只提供两类业务原子能力：按可寻址地址读取一个对象或其内容页；按文件夹或关键词得到候选文件引用。所有上游调用均为只读，不写文件、不移动、不删除、不调用 `undo`，也不读取历史。

## 部署与凭据要求

- `gateway.yaml` 直接连接官方远端中继 `https://relay.desktopsteward.com/mcp`，为 `read_file`、`list_folder`、`search_files`、`show_rules` 分别绑定一个私有 `adapter_only` 工具源。适配器未使用任何 npm 包，也没有本地 stdio 启动方式。
- 上游不是公开数据服务：用户电脑上必须安装并运行 Desktop Steward 应用，电脑保持开机且联网，并按官方流程用应用面板显示的 8 位代码完成中继登录。登录没有完成时，上游会拒绝或无法返回文件；适配器将可识别的错误映射为 `OBJECT_AUTH_REQUIRED`，搜索运行时返回 `{ok:false,error:{kind:"api",...}}`。
- 节选没有给出任何可放入 `Authorization` 的静态 Bearer 令牌或环境变量名，因此 `gateway.yaml` 不伪造请求头，也不包含实际凭据。若网关不能自行完成该远端的登录握手或会话保持，需要由部署方按官方支持的方式配置网关的 MCP 鉴权；这一步未在真实网关上验证。
- 需要登录和本机应用在线，所以没有“无凭据可直接成功”的公开示例。manifest 中的示例是默认可读文件夹下真实可解析的地址格式；实际读取要求用户电脑上存在对应文件或文件夹。

## 对象与业务输入输出

### `file`

- 地址：`desktop-steward-ea9a1d11@file=<URL编码路径>[&offset=N&limit=M]`
- 业务输入：已授权可读文件夹中的文件路径；`offset` 默认 0，`limit` 默认 400，范围 1–2000。调用者只需给路径，不需要先取内部 ID。
- 上游工具：`read_file(path, offset, limit)`。
- 中间转换：从结果 `content` 中取文本页，解析首行 `路径 (lines a–b of N)`，去掉末尾的 “Call again with offset …” 提示。文本页输出 `kind:"text"`、`content`、`lineStart`、`lineEnd`、`totalLines`、`hasMore`。图片结果输出 `kind:"image"`、`mimeType`、`base64`。二进制、过大、无文本层或纯提示结果输出 `kind:"note"` 和 `message`。
- 输出：指定文件的一页；`links.next` 和 `links.prev` 是同类型的可冷启动地址，仅在有更多页或 `offset>0` 时给出，不预取下一页。
- 错误：路径不存在、超出允许文件夹、路径是文件夹、仅存在于 iCloud 未下载、完整版才有 PDF/Word 阅读能力等，分别抛出带 `code` 的错误。

### `pdf`

- 地址：`desktop-steward-ea9a1d11@pdf=<URL编码路径>[&offset=N&limit=M]`
- 业务输入：以 `.pdf` 结尾的文件路径，以及同样的分页参数；其他扩展名在解析地址时直接拒绝。
- 上游工具：`read_file(path, offset, limit)`。
- 中间转换：与 `file` 的文本页解析相同，但只产出 `pdf` 类型。上游 `read_file` 在包含 PDF 阅读器的完整版中才提取 PDF 文本；公开核心构建会返回“cannot read PDF or Word text”，适配器将其映射为 `OBJECT_UNSUPPORTED_CONTENT`。扫描件没有文本层时上游可能正常返回一条提示，此时输出 `kind:"note"`。
- 输出：PDF 的一页文本及 `links.next/prev`。不提供填写、签名、涂黑、合并、拆分或旋转等写操作。

### `folder`

- 地址：`desktop-steward-ea9a1d11@folder=<URL编码路径>[&depth=N]`
- 业务输入：已授权可读文件夹路径；`depth` 默认 1，范围 1–4。
- 上游工具：`list_folder(path, depth)`。
- 中间转换：解析上游的文本目录树。按缩进还原层级，`[名称]` 生成 `folder` 引用，带大小和日期的行生成 `file` 引用；iCloud 未下载的行没有可用引用，放入 `data.unavailable`；上游 500 项截断提示会置 `truncated:true`。返回结果类型为 `collection`，`data.items` 的每一项都有可解析的 `ref` 和单行 `text`。
- 输出：本页目录项；`links.parent` 仅在目录位于 `~/` 或 `~\` 下且父目录不是 `~` 本身时提供，不预取目录项内容。
- 限制：上游最多列出 500 项、深度最多 4；路径名本身以双空格、日期样式结尾或严重依赖缩进字符时，文本解析可能不准确，此时应使用 `file_search` 或更具体的子目录。

### `file_search`

- 地址：`desktop-steward-ea9a1d11@file_search=folder=<URL编码路径>&q=<URL编码关键词>&in=name|content[&max=N]`
- 业务输入：一个已授权可读文件夹、非空关键词、搜索位置 `name`（文件名，支持上游的 `*`、`?` 通配）或 `content`（文件内文本），以及可选 `max`（默认 50，范围 1–500）。
- 上游工具：`search_files(folder, query, in, max_results)`。
- 中间转换：解析上游文本结果的头行数字作为 `total`，去掉每行固定缩进；文件名命中直接拼成文件引用；内容命中解析 `相对路径:行号:片段` 并生成对应文件引用，保留单行片段。上游只搜索纯文本内容，不搜索 PDF 和 Word 内部文本。
- 输出：类型为 `collection` 的一页候选引用，无命中时 `items` 为空并给 `note`。上游没有页偏移参数，只有结果上限，因此不伪造 `next/prev`；`truncated` 表示可能还有结果，调用者可缩小关键词或提高 `max`。
- 限制：只能搜索用户已打开的文件夹；隐藏文件和 `node_modules` 被上游跳过；超时或结果上限可能导致部分结果。

## 搜索运行时

- 导出 `engine.id = "gateway.search:desktop-steward-ea9a1d11"`，`engine.group = "gateway.search"`，`engine.name = "desktop-steward-ea9a1d11"`，与 manifest 的 `search_engines[0].id` 一致。
- 一次搜索的执行链：先用 `show_rules` 读取“The AI can read and search: …”一行，得到当前授权可读文件夹；再对每个文件夹调用 `search_files`，模式固定为 `name`，每个文件夹的候选数按 `options.recallLimit` 均分，最后截断到召回上限。结果为单行 `text`，附文件夹名，`ref` 是可直接读取的 `file` 地址；不预读文件内容。
- `options.signal` 在每次文件夹调用前检查；取消或失败会返回 `{ok:false,latencyMs,error:{kind:"api",message}}`。个别文件夹失败但其他文件夹有结果时保留已有结果；全部失败且没有结果时返回失败。
- 仅搜索文件名，不搜索文件内容；内容搜索需通过 `file_search=...&in=content` 对象地址指定文件夹。`show_rules` 的文件夹列表用逗号加空格连接，若用户路径本身包含逗号和空格，拆分可能不完整，这是上游文本接口的限制。

## 上游工具与转换汇总

| 业务入口 | 上游工具 | 必要转换 |
| --- | --- | --- |
| `file` / `pdf` 地址 | `read_file` | 解码路径和分页参数；解析文本页头、图片内容或提示；生成 next/prev 地址 |
| `folder` 地址 | `list_folder` | 解析缩进目录树、条目类型、大小日期、iCloud 未下载与截断标记；生成子项和父目录引用 |
| `file_search` 地址 | `search_files` | 解码文件夹、关键词、模式、上限；解析头行计数和命中行；拼出文件引用 |
| 搜索运行时 | `show_rules` → `search_files` | 从规则文本取可读文件夹，再逐文件夹按名称搜索并合并为候选 |

## 未实现与未实测说明

- 没有声明 `form` 对象：节选只在官方闭源 bundle 的说明里提到 `fill_pdf`、`sign_pdf` 等名称，没有给出输入输出 Schema，公开核心源码也没有注册这些工具。无法仅凭证据实现“读取或定位表单”的只读对象，也没有猜测其参数。所有写入类 PDF 工具同样不在只读范围内。
- 没有把上游的 `history`、`disk_usage`、`find_duplicates`、`file_info`、`write_file`、`edit_file`、`move_files`、`delete_files`、`undo` 等逐个搬成业务能力；它们要么是写操作，要么是可由 Agent 基于 `folder` 和 `file` 引用自行组织的分析。
- 适配器代码未对真实远端中继做端到端实测，因为任务未提供可用账号、8 位登录码或网关鉴权配置。已核对的是公开核心源码中上述工具的注册名、参数和文本返回格式。
- 测试或部署时请勿把真实登录码、令牌写入仓库；本包不包含任何实际凭据。
