# bar-chart-race-video-maker-csv-to-mp-9d6dbaa2

## 概述

本适配器对接 Apify MCP 远端服务上的单个工具 `bloodvenom1331/data-to-chart-race-video`（Bar Chart Race Video Maker (CSV to MP4)）。上游节选只暴露一个 Actor 生成工具，没有可查证的搜索工具或独立的结果读取工具，因此本适配器只声明一个业务对象类型 `video`，`provides` 为空数组，不提供搜索能力。

## 业务输入

唯一入口是 `resolve(address, options, ctx)`，地址格式为：

```
bar-chart-race-video-maker-csv-to-mp-9d6dbaa2@video=<base64url(JSON actor input)>
```

- 去掉 `@` 后的 `video=` 部分由平台按首个 `@` 分发后传入。
- `<base64url(JSON actor input)>` 是调用者提供的 Actor 输入对象经 UTF-8 JSON 序列化后再做 base64url（无填充）编码的结果。
- 生成方式示例（Node.js）：`Buffer.from(JSON.stringify(input)).toString('base64url')`。
- 输入对象必须是 JSON 对象，不能是数组、字符串或 `null`；否则抛出 `OBJECT_INVALID_REF`。
- 适配器不解析、不猜测也不改写 Actor 输入字段，字段名和取值要求以 Apify Actor 的输入 Schema 为准。
- manifest 中的示例 `...@video=e30` 对应 `e30` = base64url(`{}`)，用于展示地址格式；空输入能否被 Actor 接受取决于上游是否全部字段都有默认值。

## 业务输出

`resolve` 成功时返回：

```js
{
  type: 'video',
  data: {
    input: { /* 解码后的 Actor 输入对象 */ },
    result: { /* 上游工具返回内容 */ }
  }
}
```

`result` 的取值规则：

1. 若上游返回 `structuredContent`，直接使用；
2. 否则取 `content` 中所有 `type: "text"` 的文本拼接后尝试 `JSON.parse`；
3. 文本不是合法 JSON 时保留为 `{ text: "..." }`，不丢弃上游真实返回。

适配器不创建未经验证的 `links`，因为上游节选未提供可由本适配器冷启动读取的独立数据集、PDF 或幻灯片对象。

## 错误码

- `OBJECT_INVALID_REF`：地址格式错误、base64url 解码失败或解码结果不是 JSON 对象。
- `OBJECT_AUTH_REQUIRED`：上游错误信息包含未授权、禁止访问、无效 token、401、403 或 auth 等凭据相关信号。
- `OBJECT_UPSTREAM_ERROR`：上游返回 `isError: true` 的其他错误。
- `OBJECT_EMPTY_RESPONSE`：上游未返回 `structuredContent` 且没有可用文本。

## 上游工具及中间转换

- 网关绑定的原生工具名：`bloodvenom1331--data-to-chart-race-video`（Apify MCP 对 `owner/actor` 形式 Actor 工具的 `owner--actor` 命名）。
- 上游端点：`https://mcp.apify.com/?tools=bloodvenom1331/data-to-chart-race-video`。
- 中间转换仅包括：
  1. 从 `video=` 地址中校验并 base64url 解码出 JSON 对象；
  2. 通过 `ctx.mcp.call('bloodvenom1331--data-to-chart-race-video', input)` 把该对象作为工具参数原样传给上游；
  3. 检查 `isError`，从 `structuredContent` 或文本 `content` 中提取真实返回并包装为 `video` 对象。
- 代码不直接访问 Apify HTTP API，不依赖搜索历史、会话、工具列表或对话上下文，不缓存对象。

## 部署

将 `asg-extension.json`、`index.mjs` 放入扩展包目录，将 `gateway.yaml` 合并到网关配置。网关按私有 `adapter_only` 方式绑定唯一原生工具，`extensions` 键与 manifest 的 `adapterId` 完全一致。

## 凭据要求

- 需要在网关环境中提供 `APIFY_TOKEN`。
- `gateway.yaml` 中仅写占位符 `Authorization: "env:APIFY_TOKEN"`，不包含任何实际凭据。
- 由于配置只写 `env:APIFY_TOKEN`，环境变量值应设置为完整的请求头值，即 `Bearer <Apify API token>`（包含 `Bearer ` 前缀和空格），或在网关支持时由部署侧保证该占位符展开为合法 Authorization 头值。
- 远端说明提到 OAuth 可作为替代方式，但本适配器以静态 `Authorization` 头方式配置，不实现交互式 OAuth 流程。
- 该工具运行会产生 Apify 平台费用（按结果计费），没有凭据时调用会失败。

## 未实测情况与限制

- 编写环境没有网络访问和目标 Apify 凭据，`resolve` 的端到端调用未实测。
- 任务材料只提供服务注册信息、工具选择器和对象类别，没有提供 Actor 的输入/输出 Schema；因此适配器不假设任何具体输入字段名，由调用者在地址中提供完整输入对象。实际可用的输入示例需从 Apify Console 中该 Actor 的输入 Schema 获取。
- 按 Apify MCP 的动态 Actor 工具命名规则绑定为 `bloodvenom1331--data-to-chart-race-video`；若上游 `tools/list` 实际名称不同，只需调整 `gateway.yaml` 的 `tool` 字段，无需改动地址编码逻辑。
- 该上游工具的实际行为是触发 Actor 运行并生成视频，会创建运行记录并可能计费，并非无副作用的缓存读取；适配器代码侧只通过 `ctx.mcp.call` 调用上游，不执行其他写操作，但上游调用本身具有生成和计费副作用，这是该节选暴露的唯一工具所决定的。
- 未实现搜索、分页、独立数据集读取或 `links`，因为材料中没有可查证的上游搜索接口或可按 ID 冷启动读取这些对象的工具。
