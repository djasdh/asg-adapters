# PixVerse V7 BeatAPI 单源适配器

- 适配器 ID：`pixverse-v7-beatapi-681a30b6`
- 上游项目：BeatAPI 的 `pixverse-v7-mcp`（`io.github.BeatAPI/pixverse-v7-mcp`）
- 上游仓库：https://github.com/BeatAPI/pixverse-v7-mcp
- 上游 npm 包：`@beatapi/pixverse-v7-mcp@1.0.0`
- 托管地址：https://beatapi.io/mcp
- 文档与价格：https://docs.beatapi.io/api-reference/video-api/pixverse-v7 、https://beatapi.io/pricing

## 提供对象

仅提供 `model` 对象，地址格式：

```text
pixverse-v7-beatapi-681a30b6@model=pixverse-v7
```

该对象调用上游只读工具 `pixverse_v7_pricing_and_specs`，返回模型规格、计费规则与实时价格相关信息。该工具按上游文档不需要 API 密钥。

未提供视频生成或文件上传对象，因为这些是写操作；也未提供任务状态对象，因为节选未给出可核实的任务 ID 格式，无法提供真实可用的示例引用。

## 部署与凭据

`gateway.yaml` 使用 npm 包通过 `npx -y @beatapi/pixverse-v7-mcp@1.0.0` 启动 stdio MCP。该包声明需要的环境变量为 `BEATAPI_API_KEY`，配置中仅以 `env:BEATAPI_API_KEY` 占位，不包含实际密钥。

虽然 `pixverse_v7_pricing_and_specs` 本身无需凭据，但上游服务端初始化过程可能仍检查该环境变量是否已设置；如运行环境要求该变量存在，请在部署平台配置 `BEATAPI_API_KEY`。也可以改用托管地址 `https://beatapi.io/mcp`，届时请求头 `Authorization` 需提供 `Bearer <BEATAPI_API_KEY>`。

## 实测情况

本适配器未连接线上服务或真实 API 密钥进行实测。对上游响应的解析依据节选中的说明：优先读取 `structuredContent`，否则读取首条文本内容并解析 JSON；当上游工具返回 `isError` 时抛出错误，并区分凭据错误。

仅支持只读调用，不调用任何生成、上传或其他写操作。
