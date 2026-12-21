# Vertov AI 视频模型 API 价格雷达适配器

## 上游

- 服务名称：Vertov — AI Video Model API Pricing Radar
- 上游仓库：https://github.com/huanxingniao/vertov-mcp
- MCP 地址：`https://video-model-price-radar.pages.dev/mcp`
- 传输方式：Streamable HTTP
- 凭据要求：无需凭据。上游为公开只读 MCP 服务，本适配器不设置任何请求头，也不需要环境变量或密钥。
- 本适配器只通过 `ctx.mcp.call` 调用上游工具，不调用任何写操作。

## 可用对象

对象地址均由扩展 ID `vertov-ai-video-model-pricing-radar-6899a957` 加 `@` 和地址片段组成。

- `model=<slug>`：一个被追踪的 AI 视频模型，数据来自 `list_supported_models`。slug 由上游模型名称转为小写并把非字母数字字符折叠为连字符，例如 `Wan 3` 对应 `wan-3`，`Seedance 2.5` 对应 `seedance-2-5`。
- `api=<model-slug>/<resolution>`：某模型在 `480p`、`720p` 或 `1080p` 下的渠道报价对比，数据来自 `compare_model_providers`。`resolution` 只接受这三个值。对比中的渠道行内嵌在该对象的 `data.providers` 或 `data.comparison` 中，不是独立的永久地址。
- `video=<model-slug>/<resolution>/<seconds>x<count>`：某模型、分辨率、单条时长和生成条数下的预算估算，数据来自 `estimate_video_cost`。单条时长允许 1 到 600 秒，条数允许 1 到 100000。它是估算场景对象，不是视频文件。

示例：

```text
vertov-ai-video-model-pricing-radar-6899a957@model=wan-3
vertov-ai-video-model-pricing-radar-6899a957@api=seedance-2-5/1080p
vertov-ai-video-model-pricing-radar-6899a957@video=kling/720p/5x200
```

`api` 与 `video` 的解析会先通过 `list_supported_models` 把 slug 映射回上游模型显示名称，再调用对应工具，因此已知 ref 可以冷启动读取，不依赖之前的搜索或会话。

## 关系与搜索

- `api` 对象的 `links.model` 指向对应模型。
- `video` 对象的 `links.model` 指向对应模型，`links.api` 指向同模型同分辨率的 API 报价对比。
- 搜索入口 ID：`gateway.search:vertov-ai-video-model-pricing-radar-6899a957`。搜索基于 `list_supported_models`，按模型名称匹配并返回 `model` 引用；如果查询中含 `480p`、`720p` 或 `1080p`，则返回对应分辨率的 `api` 引用。搜索不调用写操作，也不虚构不存在的模型或渠道。

## 网关配置与部署

`gateway.yaml` 绑定了三个上游原生工具：

- `list_supported_models` → `vertov_list_supported_models`
- `compare_model_providers` → `vertov_compare_model_providers`
- `estimate_video_cost` → `vertov_estimate_video_cost`

三个实例均为 `adapter_only: true`，只供本扩展使用。未使用的 `find_cheapest_video_api` 不会绑定到网关。

部署时将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 放入 ASG 扩展目录并由平台加载即可。`index.mjs` 是单文件 ESM，无第三方依赖，不需要构建步骤。

## 未实测说明

本次交付未对线上端点进行实际调用测试，内容依据给定的上游 README、公开描述和注册表信息实现。上游未提供各工具完整的入参和返回 JSON Schema，因此：

- `list_supported_models` 按无参数调用处理。
- `compare_model_providers` 使用 `model` 与 `resolution` 参数。
- `estimate_video_cost` 使用 `model`、`resolution`、`seconds_per_clip`、`clip_count` 参数，未传可选支付方式过滤条件。

如果上游后续调整工具名、参数名或返回包裹结构，可能需要同步调整适配器。当前无法保证线上返回字段与上游 README 描述完全一致。
