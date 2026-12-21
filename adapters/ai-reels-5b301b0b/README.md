# AI Reels 适配器（ai-reels-5b301b0b）

## 身份与范围

- 适配器 ID：`ai-reels-5b301b0b`。
- 上游注册表身份：`co.aireels/ai-reels`，显示名 AI Reels，版本 0.3.0。
- 平台元数据列出 TikTok；这只是上游平台的用途标签，不是适配器身份。AI Reels 实际生成竖版短视频并面向 Reels、TikTok、Shorts。
- 本适配器只暴露只读业务能力：搜索账户成品 Reel、读取成品 Reel 库或单个 Reel、读取素材图片库或指定图片、读取已导入源视频的状态与转录。不调用任何创建、渲染、导入、编辑或反馈工具，不消耗 credits。

## 凭据、授权与部署

1. 上游是托管远程 MCP：`https://aireels.co/mcp`，Streamable HTTP，使用 OAuth 2.1 + PKCE + 动态客户端注册。没有 API key，也没有可匿名读取的公开数据。
2. 用户必须先在支持远程 MCP OAuth 的网关或客户端中完成 AI Reels 登录授权（Google 或邮箱账户；新账户含免费 credits）。授权令牌由网关/客户端持有，不写入扩展包，也不需要 `env:` 密钥。
3. 将三个源文件放入扩展包目录，由网关加载 `asg-extension.json` 和 `gateway.yaml`。`gateway.yaml` 中四个原生工具各自绑定独立私有实例，并全部列入 `extensions.ai-reels-5b301b0b.mcp_sources`。
4. 若网关不支持该远程服务的 OAuth 挑战流程，工具调用会返回 401 或未登录错误，本适配器将其映射为 `OBJECT_AUTH_REQUIRED`；此时需先解决网关授权能力，不能靠配置文件绕过。
5. `video` 的示例地址 `ai-reels-5b301b0b@video=src_REPLACE_WITH_EXISTING_SOURCE_ID` 只演示格式。材料没有给出账户内真实 `src_` 标识，且本适配器不提供写操作 `import_video`，使用前必须替换为账户中已存在的源视频 ID。

## 业务能力：输入、上游工具与输出

### 1. 搜索成品 Reel

- 业务输入：查询词 `query`；搜索运行时的 `options.recallLimit`（默认 10，最大 50）与 `options.signal`。
- 上游工具：`list_reels`，无业务参数。
- 中间转换：读取上游 `structuredContent`，若缺失则解析首个 text content 的 JSON；用通用数组提取器取得 Reel 行；把查询按空白拆分并转小写，对整行 JSON 做全部关键词包含匹配（AND）；取出 `rel_` 前缀标识，生成 `short-video` 引用。
- 业务输出：`{ ok: true, latencyMs, results: [{ ref, text }] }`。每条 `text` 压成单行；不预取 Reel 详情。失败返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。
- 说明：这是对账户作品库的本地关键词筛选，不是上游语义搜索；只处理 `list_reels` 实际返回的数组。

### 2. short-video：成品 Reel

- 业务输入：
  - `ai-reels-5b301b0b@short-video=library`：读取作品库一页候选。
  - `ai-reels-5b301b0b@short-video=<rel_id>`：读取一个指定成品 Reel。
- 上游工具与参数：
  - 库：`list_reels`，无参数。
  - 单个：`get_reel`，参数 `{ reel_id: "<rel_id>" }`。
- 中间转换：库模式把返回行中的 `rel_` 标识提取为 `items: [{ ref, text }]`；没有可解析 `rel_` 标识的行被跳过，不生成不可解析引用。单对象模式保留 `get_reel` 原始返回对象在 `data.item`，并在 `data.items` 放入同一对象的可解析引用；标题取 `title`、`name`、`caption`、`label`、`description`、`status`、`id` 中首个非空字符串，否则回退为 ID。
- 业务输出：`{ type: "short-video", data: { items, item? } }`；`item` 仅单对象读取出现。不预取项目、素材或源视频。

### 3. image：素材图片 / Logo

- 业务输入：
  - `ai-reels-5b301b0b@image=library`：读取素材库图片候选。
  - `ai-reels-5b301b0b@image=<ast_id>`：读取指定图片素材。
- 上游工具与参数：`list_library`，无参数；两种地址都调用它。
- 中间转换：从返回行中递归查找以 `ast_` 开头的字符串标识；库模式生成 `items: [{ ref, text }]`。单对象模式在同一个 `list_library` 结果中按完整 `ast_` 标识精确匹配，只有唯一精确命中才返回该行；未命中抛 `OBJECT_NOT_FOUND`，不取近似项或首项。
- 业务输出：`{ type: "image", data: { items, item? } }`，`item` 为 `list_library` 的原始行。材料未记载按 ID 直接读取单个素材的工具，因此单对象读取需要冷启动扫描素材库返回的数组；未暴露 `list_assets`、`add_logo` 等依赖项目上下文或写操作的工具。

### 4. video：已导入的长视频源

- 业务输入：
  - `ai-reels-5b301b0b@video=<src_id>`：读取源视频状态与转录开头。
  - `ai-reels-5b301b0b@video=<src_id>&from=<秒数>`：从指定秒数继续读取转录。
- 上游工具与参数：`get_source_video`，参数 `{ source_id: "<src_id>" }`；带 `from` 时增加 `from_seconds: Number(秒数)`。
- 中间转换：保留上游原始对象在 `data`；若 `data.transcript_continues_at` 非 null、非 undefined、非空，则生成顶层 `links.next = { ref: "ai-reels-5b301b0b@video=<src_id>&from=<该值>", text: "继续读取后续转录" }`。不预取下一页。
- 业务输出：`{ type: "video", data, links? }`。
- 说明：`src_` 只能由未暴露的写工具 `import_video` 产生，或来自账户中已有的导入记录；本适配器不创建源视频。

## 通用解析、错误与安全

- 只调用 `ctx.mcp.call`。工具参数中不出现上游内部 ID 的额外前置查询；单对象读取直接使用地址中的 `rel_`、`ast_` 或 `src_` 标识。
- 成功响应优先读取 `structuredContent`；否则读取 `content` 中类型为 `text` 的部分并 `JSON.parse`。无法解析时抛 `OBJECT_UPSTREAM_ERROR`，不把错误响应包装成业务对象。
- 上游 `isError` 时提取文本；出现 401、unauthorized、not signed in、sign in、oauth、token expired/invalid 等字样时抛 `OBJECT_AUTH_REQUIRED`，其他情况抛 `OBJECT_UPSTREAM_ERROR`（消息截断到 300 字符）。
- 非法地址抛 `OBJECT_INVALID_REF`；精确查找不到的图片抛 `OBJECT_NOT_FOUND`；其他上游错误保留可读中文说明。
- 所有调用只读，不创建、不修改、不删除、不提交反馈，也不调用 `dry_run` 或真实渲染工具。
- 不提供 `find_trend_templates`、`get_trend_template`、`find_workflows`、`get_workflow`、`get_balance`、`list_templates`：材料没有给出趋势模板/工作流的完整参数名与可解析 ID 规则，且它们不属于本次要求的短视频、图片、视频对象；避免猜测接口或伪造引用。

## 未实测与已知边界

- 未进行真实 OAuth 登录，也未向上游发出任何真实调用；本包依据目录 `server.json`、README、安装说明和技能文档中的工具名与字段说明实现。
- 材料没有提供任何真实的 `rel_`、`ast_`、`src_` 值；`short-video=library` 与 `image=library` 的示例不依赖具体 ID，但要求用户已授权且库可正常返回。`video` 示例是格式占位，不能直接读到数据。
- `get_reel` 使用参数名 `reel_id`，依据文档反复出现的 `reel_id` 与 `get_reel` 职责；`get_source_video` 的 `source_id`、`from_seconds` 与 `transcript_continues_at` 来自文档。未见到完整输入输出 JSON Schema，真实响应外层结构和标题字段名未实测。
- `list_reels` 与 `list_library` 的分页参数、排序和总数上限未在材料中说明；代码只处理返回体中第一个非空数组。若上游分页，搜索与图片精确查找只覆盖该次返回的页，可能漏项并返回空结果或 `OBJECT_NOT_FOUND`。
- 搜索不保证上游按相关度排序，只保留上游行顺序；`recallLimit` 为本适配器截断值。
- 单对象 `short-video` 与 `image` 返回 `items` 加 `item` 的对象结构，是为了同时满足集合页 `items` 引用记录契约与直接读取详情；它们不是材料中的上游原生返回结构。
- 上游若仅在普通文本中返回非 JSON 内容，本适配器会报解析错误，而不是猜测文本格式。
