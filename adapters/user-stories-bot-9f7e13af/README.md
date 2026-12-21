# User Stories Bot 适配器

适配器 ID：`user-stories-bot-9f7e13af`。本适配器只读，只暴露能由上游只读工具直接查证的对象，不提供搜索能力。

## 上游与地址

- 上游：`com.userstoriesbot/mcp`，仓库 `shkomg/userstoriesbot-mcp`，文档版本 `0.1.1`。
- 服务地址：`https://app.userstoriesbot.com/api/mcp`，传输方式为 Streamable HTTP 远程 MCP。
- 使用的原生只读工具：`run_status`、`videos_list`、`stories_get`。
- `demo_record` 会创建录制任务并消耗额度，属于写操作，未绑定也未调用。

## 凭据要求

- 必须提供组织 API Key，并以 `Authorization: Bearer <USB_MCP_KEY>` 发送。
- 网关配置只使用环境变量占位符 `env:USB_MCP_KEY`，本文件不包含任何实际凭据。
- 需要由组织管理员在 User Stories Bot 控制台创建 Key，并先在目标仓库安装 User Stories Bot GitHub App。
- Key 只能看到其组织安装所覆盖的仓库；运行记录和用户故事也仅限该 Key 所属组织。因此本适配器不存在无凭据可成功读取的公开示例。

## 对象与定位方式

- `run=<runId>`：读取一次录制运行。成功运行时附带视频引用和 `stories` 关联。
- `video=<runId>/<编码后的 name>`：读取该运行中的一个视频，每次解析都会通过 `run_status` 重新取得当前有效的临时链接。视频名需要按 `encodeURIComponent` 编码。
- `stories=<runId>`：读取已结束运行的用户故事和演示步骤。若上游尚未写入内容，会返回空列表。
- `videos=<编码后的 owner/repo>`：按仓库列出视频库分页。实现固定请求 `limit=50`，把上游 `nextCursor` 编码进下一页引用，不向调用方暴露游标参数。
  - 带 `runId` 和 `name` 的运行视频会生成可解析的 `video` 引用并放入 `data.items`。
  - 没有独立地址的指南视频等条目内嵌在 `data.embedded`，不会生成不可解析的引用。

`owner/repo`、`runId`、视频名和游标都按 URI 组件编码。已知 `runId` 或仓库地址即可冷启动读取，不依赖先调用搜索或列出接口。`user` 和 `branch` 没有对应的上游只读查询接口；`branch` 只作为 `demo_record` 的写入参数出现，因此未暴露。运行状态已用 `run` 对象表达，不额外伪造 `poll` 对象。

## 部署

将 `gateway.yaml` 片段合并到网关配置，并把环境变量 `USB_MCP_KEY` 设置为实际的 User Stories Bot API Key。上游是托管远程服务，不需要安装 npm 包或本地启动进程。网关为每个原生工具绑定一个独立 MCP source，并全部加入本扩展的 `mcp_sources`。

## 未实测情况

- 未使用真实账号、真实 API Key 或真实仓库对该服务进行联调；实现依据提供的上游 README 与工具说明。
- 假定 MCP 调用结果优先提供 `structuredContent`，缺失时尝试解析首个文本内容块中的 JSON。
- 未实测 `nextCursor` 的具体形式、视频名在单次运行内是否唯一，以及上游错误文本的所有变体；代码按精确视频名匹配，并把包含 `not found` 的错误映射为 `OBJECT_NOT_FOUND`，把包含仓库不可用或鉴权字样的错误映射为 `OBJECT_AUTH_REQUIRED`，其余错误保留为上游错误。
- 上游说明视频链接会在几分钟后过期；引用本身保持稳定，但返回的 URL 不是长期链接。
