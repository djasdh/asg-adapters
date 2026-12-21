# Tuck 视频压缩与上传限制适配器

## 上游与地址

- 适配器 ID：`tuck-exact-mb-video-bitrate-upload-l-f8c13784`
- 上游 MCP：`io.github.hyperdrive-build/tuck`，版本 `1.0.0`
- 远端地址：`https://tuckvideo.com/mcp`（Streamable HTTP）
- 上游仓库：`https://github.com/hyperdrive-build/.github`，子目录 `mcp/servers/tuck`
- 官网：`https://tuckvideo.com/`

## 部署

直接将 `gateway.yaml` 中的 `tuck_app_guide` 绑定到远端 MCP 地址即可，无需本地安装或 `npx`。网关通过 `ctx.mcp.call` 调用只读工具 `tuck_app_guide`，不调用任何写操作，也不依赖历史搜索、工具列表或会话状态。

## 对象与地址

当前声明一个 `video` 对象，作为 Tuck 产品指南单例：

```text
tuck-exact-mb-video-bitrate-upload-l-f8c13784@video=guide
```

对象内容来自上游只读工具 `tuck_app_guide`，包括产品事实、精确 MB 基准结果、零上传浏览器工具、本地 CLI/MCP 设置及 App Store 信息。地址可直接冷启动解析。

## 凭据要求

上游文档标明该 Streamable HTTP 端点为零认证、零安装，不需要任何凭据，也不包含实际密钥或 Token。若上游日后调整认证策略，需要按实际要求通过网关环境变量注入，适配器不会在代码中保存凭据。

## 能力范围与未实现部分

- 未提供搜索能力：材料中没有可验证的关键字搜索工具或搜索接口。
- 未适配 `tuck_calculate_bitrate`、`tuck_check_upload_limits`、`tuck_estimate_iphone_storage_savings` 和 `tuck_pick_preset`：材料只给出工具名称和概述，没有提供参数 Schema、必填字段、枚举值及返回结构。为避免猜测上游接口、伪造参数或伪造 ID，当前只实现可确定的零参数指南读取。
- 当前 `video` 对象是产品指南对象，不冒充具体视频文件、码率计算结果或平台上传限制记录。

## 未实测情况

本适配器未在真实网关中连接上游进行端到端实测，未验证线上 `tuck_app_guide` 的实时返回结构、网络可达性及可能的限流行为。实现会优先读取 `structuredContent`，其次尝试解析文本内容，并在上游报错或返回为空时抛出错误。
