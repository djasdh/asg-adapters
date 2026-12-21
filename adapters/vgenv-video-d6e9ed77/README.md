# vgenv Video ASG 适配器

## 上游与身份

- 上游：`io.github.SheeAI/vgenv-video`，显示名 `vgenv Video`，版本 `1.0.0`。
- 代码仓库：`https://github.com/SheeAI/minimax-h3-api-examples`，服务目录 `mcp`，来源平台为 GitHub。
- 上游远程 MCP 地址：`https://api.vgenv.com/mcp`，传输方式为 Streamable HTTP。
- 本适配器 ID：`vgenv-video-d6e9ed77`。平台来源与适配器身份分开，地址命名空间使用本适配器 ID。

## 对象与地址

- `video`：`vgenv-video-d6e9ed77@video=<id>`。按视频资源 ID 读取并跟踪已创建的视频任务。适配器校验上游返回的 `id`（或 `video_id`）与请求 ID 一致。
- `project`：`vgenv-video-d6e9ed77@project=current`。读取当前 OAuth 授权所绑定的项目。该对象只有“当前项目”这一可寻址实例，因为上游令牌按项目作用域授权。

未暴露报价和创建视频等会产生报价或付费任务的工具。`price`、`music-track` 在提供的材料中没有可独立寻址的读取接口和字段 Schema，因此未凭猜测实现；报价与最终价格属于视频或付费流程中的数据，不冒充独立对象。本适配器也不提供搜索，因为材料未给出可用的查询型工具及其参数 Schema。

## 部署与凭据

将 `gateway.yaml` 中的两个远程 MCP 工具源和扩展配置合并到 ASG 网关配置，部署 `asg-extension.json` 与 `index.mjs` 即可。两个源均为 `adapter_only`，不直接暴露给模型。

上游使用项目级 OAuth，不需要在适配器中配置 API Key，也没有 `env:` 密钥占位。需要在网关支持的上游 OAuth 流程中完成授权，并确保授权项目拥有要读取的视频；读取他人项目或未授权项目的视频会返回 `OBJECT_AUTH_REQUIRED` 或 `OBJECT_NOT_FOUND`。授权只应授予读取所需的最小范围，不要为只读用途授予创建付费任务的权限。

## 未实测与假设

- 提供的是仓库说明和注册元数据节选，没有实际执行 `tools/list`，也没有完整工具输入输出 Schema。网关中的原生工具名 `get_video`、`get_project` 及参数 `{ id }`、`{}` 需以真实上游工具清单为准；若上游名称不同，本适配器会在调用阶段失败。
- 未在真实 OAuth 项目上联网实测，未验证具体视频 ID 格式、项目响应字段和终态视频的签名地址。视频示例仅展示地址格式，不代表真实存在的视频。
- 只调用了读取工具，没有调用报价、创建、取消或其他写操作。遇到非 JSON 文本、缺少 ID、ID 不一致或上游错误时，适配器会抛错，不把错误响应当作对象数据。
