# RIXL 媒体云单源适配器（rixl-media-cloud-5a8524d6）

## 上游与地址
- 上游：RIXL Media Cloud（MCP 服务 `com.rixl/mcp`，版本 0.4.0）。
- 接入地址：`https://api.rixl.com/mcp`，Streamable HTTP。
- 凭据：可选请求头 `X-API-Key`，取自 Rixl 控制台 Project > API Keys。网关配置中通过环境变量 `RIXL_API_KEY` 注入，本仓库不保存任何实际密钥。上游说明指出端点发现与 `search_endpoints` 无需密钥，其余调用操作需要密钥。

## 部署
- 将 `asg-extension.json`、`index.mjs` 与 `gateway.yaml` 对应片段加入 ASG 配置。
- 为每个原生工具单独绑定了 `mcp_sources` 实例，均指向同一个远端 MCP 地址并携带 `env:RIXL_API_KEY`。
- 对象读取只通过 `ctx.mcp.call` 访问上游，无写操作。

## 对象与寻址
- 声明对象：`video`、`image`、`feed`、`subtitle`、`audio`、`music-track`。
- 引用格式示例：`rixl-media-cloud-5a8524d6@video=<video_id>`。
- 解析逻辑：地址匹配后调用对应读取工具，优先取 `structuredContent`，否则解析文本内容中的 JSON；上游报错按鉴权缺失/不存在/其他失败分类映射为 `OBJECT_AUTH_REQUIRED`、`OBJECT_NOT_FOUND` 或普通错误；非法地址抛 `OBJECT_INVALID_REF`。
- 因此读取时需设置有效的 `RIXL_API_KEY`；无凭据时会返回 `OBJECT_AUTH_REQUIRED`。examples 仅为格式占位，不是已有对象 ID。

## 未实测与待核对事项
- 本适配器未在真实 RIXL 凭据与真实对象上实测。
- 提供的上游节选中只出现了 `search_endpoints` 与发现能力，未给出各媒体读取工具的名称、入参字段与返回 Schema；当前工具名（`get_video`、`get_image`、`get_feed`、`get_subtitle`、`get_audio`、`get_music_track`）与 `id` 参数依据上游对象命名推断，部署前请用上游 `tools/list` 核对，如名称或参数字段不同需同步修改 `index.mjs` 与 `gateway.yaml`。
- 因缺少 `search_endpoints` 的可靠入参与输出结构，未启用 `search` 引擎能力，也未声明 `provides:["search"]`。
