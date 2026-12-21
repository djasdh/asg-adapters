# Vox by Leefast ASG 适配器

## 适配器身份与上游

- 适配器 ID：`vox-by-leefast-68576a3c`
- 适配器名称：Vox by Leefast
- 上游服务：Vox by Leefast Remote MCP Server
- 上游仓库：`leefast-ai/mcp-servers`，子目录 `servers/vox`，修订 `3705cbca8ae58d0504d648bd09ea91d7e2a065b4`
- 上游版本：`1.2.0`
- 上游地址：`https://vox.leefast.com/mcp`（Streamable HTTP）
- 平台来源与适配器身份分开：仓库来源属于 GitHub，上游服务实际为独立远程端点，适配器身份以上述 ID 为准。

## 已提供对象

- `vox-by-leefast-68576a3c@locale_catalog=supported`：公开的语言区域、音视频格式、限制与小时套餐目录，无需凭据。
- `vox-by-leefast-68576a3c@credit_balance=current`：当前账号的剩余音频秒数与 GPU 队列状态，需要 `vox_` API Key。

适配器内部调用只读工具 `vox_supported_locales` 与 `vox_credits_balance`。不调用 `vox_transcribe`、`vox_dub` 等会创建任务的写操作。

未暴露任务对象：材料没有给出可用的任务 ID 格式或已知真实任务 ID，且禁止伪造示例，因此不提供 `vox_job_status` 的对象映射。材料也未提供可验证的查询接口用于搜索，因此不声明搜索能力。

## 地址与调用

不依赖之前的搜索、工具列表或会话，可直接按固定 ref 冷启动读取：

- 公开目录：`vox-by-leefast-68576a3c@locale_catalog=supported`
- 账号余额：`vox-by-leefast-68576a3c@credit_balance=current`

上游返回优先读取 `structuredContent`；否则尝试解析文本内容中的 JSON；若为普通文本则包装为 `{ "text": "..." }`。上游工具错误会转为异常，认证相关错误使用 `OBJECT_AUTH_REQUIRED`，其余上游错误使用 `OBJECT_UPSTREAM_ERROR`，未知地址使用 `OBJECT_INVALID_REF`。

## 部署

将 `gateway.yaml` 片段加入 ASG 网关配置并加载 `index.mjs` 即可。两个上游工具分别绑定为独立 MCP 源，均为 `adapter_only`，通过网关的 `mcp_sources` 暴露给本适配器。

运行环境只需能访问 `https://vox.leefast.com/mcp`，无需安装 npm 包或额外依赖。

## 凭据要求

- `locale_catalog`：不需要凭据，公开工具可直接读取。
- `credit_balance`：需要在网关环境中设置 `VOX_API_KEY`，值为 Vox 签发的 `vox_` API Key。网关配置仅使用 `env:VOX_API_KEY` 占位，不包含实际凭据。

## 未实测说明

本适配器未在真实 ASG 网关中连接上游进行实测。端点、工具名称、认证要求来自所给官方 README 与注册信息；材料未提供各工具的具体响应字段 Schema，因此对象 Schema 使用开放对象，运行时按 `structuredContent` 或 JSON/文本内容解析。实际可用性可能受网络、上游服务变更、密钥有效性或响应格式变化影响，部署前应使用公开目录地址和已配置密钥的余额地址进行验证。
