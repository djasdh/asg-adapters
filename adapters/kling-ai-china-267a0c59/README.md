# 可灵 AI 国内版当前账号适配器

适配器 ID：`kling-ai-china-267a0c59`。本适配器只读调用可灵 AI 国内版官方 MCP 的 `who_am_i` 工具，暴露一个可独立寻址的业务对象：

- `kling-ai-china-267a0c59@user=self`：返回当前已授权可灵国内版账号的实时账号信息，包括可用模型、灵感值余额等上游 `who_am_i` 返回内容。按官方说明，查询账号与余额不消耗灵感值。

## 上游与地址

- 上游：Kling AI China Plugin（`io.github.Wlain/kling-ai-china-plugin`），仓库 `klingai-tech/claude-plugin-cn`，版本 1.0.0。
- MCP 地址：`https://klingai.com/mcp/plugin`，传输方式为 Streamable HTTP。
- 使用 `klingai.com` 国内版账号；国际版 `kling.ai` 的账号、灵感值和任务与国内版相互独立。

## 部署

按 ASG 扩展目录放置 `asg-extension.json`、`index.mjs`、本说明，并将 `gateway.yaml` 片段合并到网关配置。片段将原生工具 `who_am_i` 单独绑定为源 `kling_ai_china_who_am_i`，并在扩展 `kling-ai-china-267a0c59` 下引用该源。入口中的工具调用、参数、响应解析和错误处理均封装在适配器内部；`user=self` 可直接冷启动解析，不依赖搜索、会话或工具列表。

## 凭据要求

- 必须使用可灵国内版账号完成 OAuth 授权后才能读取账号信息，无需也不应在本适配器或配置中写入账号密码、Cookie、Token 等实际凭据。
- OAuth 授权由网关或客户端按其既有 MCP OAuth 机制完成，本适配器不自行处理授权流程。
- 上游返回未授权、认证失败或 OAuth 相关错误时，适配器返回 `OBJECT_AUTH_REQUIRED`；其他上游错误返回 `UPSTREAM_ERROR`。

## 未实测与能力边界

- 上述调用与响应解析未在真实可灵账号上实测。实现按 `who_am_i` 返回 `structuredContent` 或文本 JSON 的常见 MCP 响应格式解析；若实际响应结构不同，可能需要按实测结果调整。
- 仅实现文档中可确认的只读工具 `who_am_i`。图片生成、视频生成、音频生成、素材上传、主体或音色管理等写操作一律未实现；任务进度查询虽然有文字描述，但材料未提供其工具名、参数和 ID 格式，因此未猜测或实现 `task` 等对象。
- 未提供无需凭据即可读取的公开动态数据；在完成 OAuth 授权前，`user=self` 会以 `OBJECT_AUTH_REQUIRED` 失败。
- 未提供搜索能力。
