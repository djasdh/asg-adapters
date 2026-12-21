# Sunra 只读适配器（sunra-8fa324e3）

本扩展把 Sunra 的 MCP 上游以“只读业务对象 + 模型目录搜索”的形式暴露给 Agent。上游为 `https://mcp.sunra.ai`，认证方式为 OAuth 2.1。扩展不创建项目、不生成图片、视频、音频或 3D 模型，不确认执行计划，也不消耗积分。

## 一、业务输入与输出

### 1. `model`：Director Studio 生成模型

- 业务输入
  - 模型目录页：`sunra@model=director`
  - 单个模型：`sunra@model=director:<video|image>:<模型标识>`
- 业务输出
  - 目录页：`type: "model"`，`data.items` 为引用记录，每条含 `ref` 与单行 `text`。
  - 单个模型：`type: "model"`，`data` 为上游模型记录。
- 上游工具与调用
  - `run_command`，参数 `{ command: "director", action: "read_catalogue", args: {} }`。
- 中间转换
  - 取出 `result`，校验其包含 `video_models` 或 `image_models`。
  - 遍历这两个数组，按 `id`、`model_id`、`slug`、`model`、`name` 的顺序寻找模型标识；显示名按 `name`、`label`、`title`、标识的顺序选取。
  - 单个模型地址会重新读取同一目录并做精确匹配；匹配不到或匹配不唯一时抛错，不擅自取第一项。
  - 说明：这里的 `model` 是 AI 生成模型，不是已经生成的 3D 模型文件。

### 2. `catalogue`：Studio 目录

- 业务输入：`sunra@catalogue=<ad|director|shorts>`
- 业务输出：`type: "catalogue"`，`data` 为对应 Studio 的目录对象。
- 上游工具与调用
  - `run_command`，参数 `{ command: "<studio>", action: "read_catalogue", args: {} }`。
- 中间转换
  - 解包 `result` 并校验为对象后原样返回。目录可包含生成模型、默认项，以及该 Studio 已保存的角色、地点、道具、产品或头像等元素；具体结构由上游决定。

### 3. `project`：Studio 项目页与单个项目

- 业务输入
  - 项目列表页：`sunra@project=<ad|director|shorts>`
  - 单个项目：`sunra@project=<ad|director|shorts>:<project_id>`
- 业务输出
  - 列表页：`type: "project"`，`data.items` 为引用记录，每条含项目 ref 与单行项目名。
  - 单个项目：`type: "project"`，`data` 合并上游 `result` 与顶层 `project` 字段；顶层 `links.catalogue` 指回同 Studio 的目录对象。
- 上游工具与调用
  - 列表页：`run_command`，参数 `{ command: "<studio>", action: "list_projects", args: {} }`。
  - 单个项目：`run_command`，参数 `{ command: "<studio>", action: "get_project", args: {}, project_id: "<project_id>" }`。
- 中间转换
  - 列表页从结果数组或 `result.projects` 读取项目，按 `project_id`（兼容 `id`）生成可解析 ref。
  - 单个项目读取 `result`，并把上游顶层 `project` 信息并入 `data.project`（若尚未存在）。
  - 项目中的 takes、文件、状态、错误和项目页面地址保留上游原字段，不在适配器中跨项目组合、筛选或预取。

### 4. `account` 与 `balance`：账户与积分余额

- 业务输入
  - 账户：`sunra@account=self`
  - 余额：`sunra@balance=self`
- 业务输出
  - 账户：`type: "account"`，`data` 为上游账户对象；顶层 `links.balance` 指向余额 ref，不预取余额。
  - 余额：`type: "balance"`，`data` 为上游余额对象。
- 上游工具与调用
  - 账户：`get_account`，参数 `{}`。
  - 余额：`get_balance`，参数 `{}`。
- 中间转换
  - 解包 `result`，校验为对象后返回；不把两个工具的结果合并读取。

## 二、搜索能力

- 搜索引擎 id：`gateway.search:sunra`
- 搜索范围：Director Studio 的 `video_models` 与 `image_models`。
- 上游读取：`run_command` 的 `director / read_catalogue`。
- 查询处理：查询按空白分词，要求所有词都在模型记录的小写 JSON 文本、模式、标识与名称中出现（AND）。
- 返回：单行 `text` 的候选列表，`ref` 为 `sunra@model=director:<video|image>:<模型标识>`，可直接 resolve。
- 数量：`options.recallLimit` 默认 10，最大 50。
- 失败：返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`，不把上游错误当成空搜索成功。

## 三、部署与网关

- 文件：`asg-extension.json`、`index.mjs`、`gateway.yaml`、`README.md` 放在同一扩展目录。
- `gateway.yaml` 的 `search.sources` 中每个原生上游工具单独绑定一个实例；`extensions.sunra-8fa324e3.mcp_sources` 列出全部三个实例。
- 传输：Streamable HTTP，直接访问 `https://mcp.sunra.ai`，不启动本地进程，无 npm 依赖。
- 适配器运行环境：支持 ESM 的 Node.js，入口为 `index.mjs`。
- 网络要求：网关主机可出站访问 `https://mcp.sunra.ai`，并允许 MCP Streamable HTTP 响应。
- 超时：`run_command` 为 60 秒；账户与余额工具为 30 秒。

## 四、凭据要求

- Sunra 使用 OAuth 2.1，不需要 API Key；用户首次在 Sunra 网页登录并允许对应 MCP 连接。
- 网关不执行交互式浏览器 OAuth。部署者需先通过 Sunra 的 MCP 授权流程取得访问令牌，再把完整请求头值放入环境变量 `SUNRA_MCP_TOKEN`，例如值为 `Bearer <access_token>`。本文件不包含任何实际凭据。
- 令牌过期或撤销时，上游返回认证错误，适配器抛出带 `OBJECT_AUTH_REQUIRED`（可识别错误码时）或上游错误信息的异常；刷新令牌由部署侧完成。
- 项目与目录读取使用连接当前选中的工作区（个人或团队）。本适配器不调用切换工作区的工具，也不保存会话状态；工作区上下文需由令牌对应的连接侧确定。
- 所有示例 ref 都需要有效 OAuth 凭据才能实际读取；当前证据没有可确认的无凭据公开动态读取示例。

## 五、只读范围与未实现部分

- 只调用 `run_command` 的只读动作 `read_catalogue`、`list_projects`、`get_project`，以及只读工具 `get_account`、`get_balance`。
- 未绑定或调用创建、生成、确认、上传、重命名、删除、选择工作区等写操作。
- 未暴露单独的 `audio`、`image`、`video` 或 3D 媒体文件对象：文档没有给出可在不先知道项目内部 ID 的情况下冷启动读取单个媒体文件的稳定接口。包含媒体结果的 Studio 项目可通过 `project` 对象读取，上游返回的 takes/files 保留在项目数据中。

## 六、未实测说明

- 本实现未对 `https://mcp.sunra.ai` 做真实联网与 OAuth 实测，因为当前环境没有可用凭据。
- 依据材料来自插件仓库文档、工具清单与 Studio 操作说明；以下细节属于文档推断而非实测响应：
  - `run_command` 使用 `command`、`action`、`args`、`project_id` 顶层字段；
  - 成功响应为 `ok: true` 且内容位于 `result`，单项目响应可在顶层携带 `project`；
  - `list_projects` 的结果为数组或 `result.projects`；
  - Director 目录字段为 `video_models`、`image_models`；
  - 模型记录标识优先字段为 `id`，并保留若干兼容字段；
  - `get_account` 与 `get_balance` 为无参数工具并返回对象。
- 若生产部署的目录字段、错误结构或工具入参与上述文档推断不同，适配器会以 `OBJECT_UNREADABLE`、`OBJECT_INVALID_REF` 或上游错误失败，而不会伪造数据。
- 如果生产环境只在 ChatGPT 端点暴露扁平 Studio 工具，而主端点不提供对应 `run_command` 动作，则需要按实际部署调整网关绑定与调用映射；本次未做该切换。
