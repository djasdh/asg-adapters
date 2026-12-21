# Kanto Labs 视频取帧适配器

## 上游

- 适配器 ID：`kanto-labs-1dee0cab`
- 上游 MCP：`io.github.Akhiyugo/kanto-labs-mcp`（Kanto Labs）
- 仓库：`https://github.com/kanto-labs/kanto-labs-mcp`
- 证据版本：仓库修订 `fea1751a6997a7a026863cd8feb04555914dc919`，包版本 `2.2.0`
- 官网：`https://apify.com/kantolabs`

本适配器只暴露可由现有材料确认参数的工具 `extract_video_frames`，对应对象类型 `video`。上游其余工具虽在说明中出现，但节选没有给出足够的参数与返回字段定义，因此未猜测绑定，也未提供搜索能力。

## 地址与对象

引用格式：

```text
kanto-labs-1dee0cab@video=<encodeURIComponent(公开 http/https 视频 URL)>
```

示例：

```text
kanto-labs-1dee0cab@video=https%3A%2F%2Fmedia.w3.org%2F2010%2F05%2Fsintel%2Ftrailer.mp4
```

解析时先解码地址中的 URL，要求其为合法的 `http` 或 `https` URL，然后调用上游 `extract_video_frames`，参数为 `{"videoUrls":[视频URL]}`。对象数据优先取 MCP 的 `structuredContent`；没有时尝试解析文本内容中的 JSON；否则以 `{"text":"上游文本"}` 返回。实现不依赖上游工具列表、会话或其他对象，可由引用直接冷启动读取。

## 部署配置

网关片段使用上游 README 给出的启动方式：

```text
npx -y github:kanto-labs/kanto-labs-mcp
```

需要 Node.js 18.17 及以上、可访问 GitHub 与 Apify，并允许 `npx` 首次运行下载并构建包。网关调用超时设为 300000 毫秒。该启动命令按上游文档未固定版本，实际运行内容可能随后续仓库更新变化。

## 凭据与计费

- 必需环境变量：`APIFY_TOKEN`，由网关通过 `env:APIFY_TOKEN` 注入；未提供时无法成功调用。
- 该令牌是调用者自己的 Apify API 令牌，任务在 Apify 上运行并计费到该账户。
- 可选上游环境变量 `KANTO_MAX_CHARGE_USD` 控制单次调用美元上限，默认 1.00；本适配器未声明该变量。
- 上游说明的价格为每帧 0.002 美元，另可能有 Apify 的 actor 启动费用；失败或不可达输入按上游说明不收费。
- 本文件不包含任何实际凭据。

## 未实测说明

本适配器依据所提供的仓库说明、包信息与源码节选编写，未执行真实上游调用，也未验证 MCP 启动、鉴权、实际返回字段、业务失败形态、费用扣除及超时表现。`structuredContent`、JSON 文本与纯文本三级解析属于兼容性处理，不代表已确认某种具体响应格式；上游若在非 `isError` 结果中返回业务失败，本实现不会重构该内容，只按实际响应保留。
