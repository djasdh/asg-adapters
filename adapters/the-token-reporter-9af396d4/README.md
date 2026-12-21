# The Token Reporter 适配器

- 适配器 ID：`the-token-reporter-9af396d4`
- 上游：The Token Reporter
- MCP 地址：`https://tokenreporter.ai/mcp`（Streamable HTTP）
- 上游仓库：`https://github.com/tokenreporter/token-reporter-skill`
- 网站：`https://tokenreporter.ai`
- 凭据要求：无需登录、无需 API Key、无需环境变量或请求头。若上游以后返回 401/403 或要求认证，适配器会返回 `OBJECT_AUTH_REQUIRED`，届时需要在网关中补充 `env:NAME` 形式的认证头，不得写入明文密钥。

## 部署

将 `gateway.yaml` 合并到网关配置，并将 `asg-extension.json` 与 `index.mjs` 放入对应扩展目录。网关清单要求键名只能使用小写字母、数字和下划线，因此网关扩展键使用 `the_token_reporter_9af396d4`；ASG 清单中的适配器 ID 保持为 `the-token-reporter-9af396d4` 不变。

`gateway.yaml` 为上游三个只读原生工具分别绑定了实例：`search`、`this_week`、`today`。适配器目前只调用 `search`；`this_week` 与 `today` 没有可定位单个对象的参数，绑定但不用于解析地址。

## 对象与地址

地址由适配器 ID、对象类型、编码后的条目 URL 和可选编码标题组成：

```
the-token-reporter-9af396d4@news=<encodeURIComponent(URL)>|<encodeURIComponent(标题)>
the-token-reporter-9af396d4@event=...
the-token-reporter-9af396d4@model=...
the-token-reporter-9af396d4@project=...
```

`resolve` 会用标题（没有标题时用 URL）调用上游 `search`，再按规范化后的 URL 精确匹配记录，最多在标题检索未命中时改用 URL 再检索一次。规范化会去掉 fragment、常见 `utm_*` 参数和末尾斜杠。因此地址可以冷启动解析，不依赖先前的搜索或会话。清单中的 `examples` 只展示地址编码格式，不保证对应条目仍在最近 30 天窗口内；实际可解析地址应来自搜索结果或上游确实返回的条目。

对象字段来自上游记录的 `url`/`link`/`href`、`title`/`name`、`summary`/`description`/`snippet` 等常见字段，输出 `type`、`title`、`url`，并尽可能附带 `summary`、`publishedAt`、`kind`。没有可验证的稳定业务关联，因此不生成 `links`。

## 搜索

提供 `gateway.search:the-token-reporter-9af396d4`，按自然语言查询调用上游 `search`，返回单行结果的 `ref` 与摘要文本。单条结果只有在同时具备可识别类型（新闻、活动、模型、项目之一）、标题和 HTTP(S) URL 时才会生成，避免产生无法解析的引用。`recallLimit` 会被限制在 1–25，缺省为 10。

## 未实测与限制

- 编写时未对 `https://tokenreporter.ai/mcp` 发起真实网络调用，未实测工具返回的字段名、数组路径和 `kind` 枚举值。
- 已知上游文档确认 `search` 存在并支持按语义搜索及 `kind` 等过滤，但未给出 `kind` 的允许值；为避免传入非法枚举，适配器不发送 `kind`，而是在本地根据结果中的 `kind`/`type`/`category` 识别对象类型。
- 响应解析兼容 `structuredContent`，或 `content` 中的 JSON 文本；兼容顶层数组以及 `results`、`items`、`entries`、`data` 包装。若上游只返回自然语言或 Markdown，缺少 JSON 结构，适配器会报 `OBJECT_PARSE_ERROR`，搜索返回 `parse` 错误。
- 若上游搜索结果不含 URL、标题或可识别类型，对应记录会被跳过；按已知信息无法伪造缺失的 ID 或链接。
- 所有操作只读，不调用任何写工具。
