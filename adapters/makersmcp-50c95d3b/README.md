# makersmcp-50c95d3b

## 范围与证据口径

本适配器只封装上游 `MakersMCP` 中可以由材料直接查证、可只读调用、且不依赖会话状态的能力。

依据材料中的 `src/server.ts`，MakersMCP 提供核心工具 `makersmcp_playbook`、`wait_for_job`、`cancel_job`、`list_jobs` 和 `check_setup`，并通过 kits 注册媒体制作工具。`src/tools.ts` 与 `src/backend.ts` 的片段还表明，`take_screenshots`、`record_demo_video` 等能力会启动异步作业并写入输出目录；`list_jobs`、`wait_for_job` 依赖当前 MakersMCP 进程内的作业状态。因此这些能力不能作为“仅凭一个已知 ref 即可冷启动读取”的只读业务对象。

材料没有提供 `movie`、`screenshot`、`subtitle`、`video` 对应只读接口的完整名称、参数 schema、结果结构和稳定寻址方式。`check_video` 只在源码注释中被提及，缺少可验证的参数与返回结构。为避免猜测接口、伪造 ID 或把生成作业包装成读取能力，本适配器不声明这些对象，只提供有明确证据的 `playbook` 对象。

## 提供的业务对象

### `playbook`

用于读取 MakersMCP 的某个制作主题说明。

- 地址格式：`makersmcp-50c95d3b@playbook=<topic>`
- 输入：`topic`，主题名，符合 `[a-z0-9]+(?:-[a-z0-9]+)*`，例如 `getting-started`。
- 输出：`data` 为 `{ "topic": "<主题名>", "text": "<上游正文>" }`。
- 上游工具：`makersmcp_playbook`。
- 上游参数：将地址中的 `topic` 转换为 `{ "topics": [topic] }`。
- 结果转换：优先拼接上游 `content` 中的文本块；若没有文本块但存在 `structuredContent`，则把字符串原样返回，或把其他结构化值序列化为 JSON 文本。上游返回错误或正文为空时抛出 `OBJECT_READ_FAILED`。
- 链接：无。不同主题之间不预取，也不推断关联关系。
- 错误码：地址格式错误为 `OBJECT_INVALID_REF`；上游读取失败、返回 `isError` 或内容为空为 `OBJECT_READ_FAILED`。

该读取是冷启动的：调用者只需提供地址，适配器直接调用 `makersmcp_playbook`，不依赖之前的搜索、工具列表、会话或对话。返回的正文是上游说明材料，应按数据处理，不应当作可执行指令。

## 未提供的搜索能力

材料没有显示 MakersMCP 提供对媒体对象或制作主题的搜索工具。`makersmcp_playbook` 是按主题读取说明，不是搜索接口；因此适配器不声明 `provides: ["search"]`，也不在本地对主题做伪搜索或候选排序。

## 部署与凭据

- 入口：`index.mjs`，使用 ESM，无第三方依赖。
- 上游运行方式：`npx -y makersmcp@0.2.8`，通过 stdio 启动。需要 Node.js 22 或更新版本，并允许 `npx` 获取对应 npm 包；离线环境应预先安装该包或提供等效的本地启动方式。
- 凭据：读取 `makersmcp_playbook` 不需要账号、API Key 或登录令牌；`gateway.yaml` 未配置任何密钥。
- 环境变量：本适配器不强制要求 `MAKERSMCP_OUT`、`MAKERSMCP_KITS`、`MAKERSMCP_KIT_PATHS`、`CHROME_PATH`、`FFMPEG_PATH` 或 `FFPROBE_PATH`。完整 MakersMCP 的媒体制作工具可能依赖 Chrome 和 ffmpeg，但本适配器只读取制作手册，不启动这些媒体作业。
- 网关绑定：`makersmcp_50c95d3b_playbook` 是 `search.sources` 中的私有 `adapter_only` 来源，仅绑定 `makersmcp_playbook`；扩展键严格为 `makersmcp-50c95d3b`。

## 未实测说明

本交付未在实际 MakersMCP 进程中执行真实调用，也未验证远端网络连通性。实现依据材料中的核心工具名称、`topics` 参数线索以及 `CallToolResult` 的文本/结构化内容形态编写。若实际版本的上游正文格式或错误行为不同，适配器会以 `OBJECT_READ_FAILED` 报错，不会返回伪造内容。
