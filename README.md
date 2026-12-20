# ASG Adapters

将 MCP 的信息读取能力转换为 [ASG v0.6.2](https://github.com/djasdh/agent_search_gateway/releases/tag/v0.6.2) 可用的业务对象。一个上游一个生成会话，可通过 `fetch(ref)` 直接读取。按对象报告实测结果，缺少凭据照样收录。

首个样本：[Bilibili 原稿](adapters/bilibili-mcp/)，[独立实测记录](adapters/bilibili-mcp/verification.json)。使用上游时需安装 `mcp<2`，该版本上游依赖 FastMCP 1.x 接口。

仓库使用 MIT 许可，上游各自保留原许可。模型任务在 GitHub 托管 Ubuntu 上使用 OpenCode Go DeepSeek V4.1 Flash；仓库 Secret `ASG_FACTORY_MODEL_KEY` 只注入生成步骤。
