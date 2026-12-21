# news-feed-count-82de92f2

## 定位

本适配器封装上游 MCP 服务 `io.github.sadri-dridi/news-feed-count`（News Feed Count）。根据节选证据，该服务的职责是统计一个公开 RSS 或 Atom 订阅源中的条目数量，并丢弃标题。因此本适配器对外只提供一个业务对象类型 `feed`，不提供搜索能力，也不把上游工具逐个暴露。

## 业务输入

- 业务能力：读取一个公开 RSS/Atom 订阅源的条目计数结果。
- 地址格式：`news-feed-count-82de92f2@feed=<URL 编码的 http(s) 订阅源地址>`。
- 示例：`news-feed-count-82de92f2@feed=https%3A%2F%2Fhnrss.org%2Ffrontpage`。
- 直接传 `feed=` 后的内容可以是 URL 编码后的完整地址；地址必须以 `http://` 或 `https://` 开头。
- 冷启动可用：只要持有合法的订阅源地址，无需先调用任何搜索或列表工具。

## 业务输出

- 返回 `{ type: "feed", data }`。
- `data` 保留上游返回的计数字段（如存在），并附带实际查询的 `url`。
- 不返回文章标题或正文，因为上游明确说明标题会被丢弃。
- 不提供 `links`，因为证据中没有可定位的关联对象或后续页。

## 上游工具与中间转换

- 上游工具：`news_feed_count`（见 `gateway.yaml` 的私有 `adapter_only` 绑定）。
- 参数转换：适配器把地址中 `feed=` 之后的部分进行 URL 解码，校验为 http(s) 地址后，以 `{ url }` 调用上游工具。调用者无需自己处理内部 ID 或额外参数。
- 响应解析：优先读取 `structuredContent`；若不存在，则从 MCP 文本内容中解析 JSON；若文本是纯数字，则包装为 `{ count: number }`。
- 错误映射：地址不符合格式时抛出 `OBJECT_INVALID_REF`；上游错误文本包含认证或权限关键词时抛出 `OBJECT_AUTH_REQUIRED`；其余上游错误或无法解析的响应直接抛错。适配器不会把工具错误当作业务对象返回。

## 部署

- 把 `asg-extension.json`、`index.mjs`、`gateway.yaml` 按平台扩展包方式部署。
- 扩展的 `gateway.yaml` 键必须与 manifest 的 `adapterId`（`news-feed-count-82de92f2`）一致。
- 上游为远端 Streamable HTTP MCP，地址固定为 `https://agent-observatory-sensor.nolimit-observatory.workers.dev/s/news-feed-count/mcp`，由网关按 `mcp_sources` 启动并调用。
- 单次读取超时设置为 30000 毫秒。

## 凭据要求

- 上游文档只描述了公开 RSS/Atom 订阅源的能力，未声明需要 API Key、登录或其它凭据；`gateway.yaml` 中没有配置 `headers`。
- 如果被查询的订阅源本身需要认证，或者上游服务后续新增访问控制，则可能返回 `OBJECT_AUTH_REQUIRED` 或上游错误，需要在网关侧按平台要求补充 `env:NAME` 形式的凭据占位（不得写入实际密钥）。

## 未实测情况

- 节选只提供了服务描述、远端地址和对象名称列表，没有给出 `news_feed_count` 工具的完整输入 Schema、输出 Schema 或实际响应样例。
- 因此以下内容是基于节选证据做出的最小实现假设，尚未在真实上游上实测：
  - 工具名称为 `news_feed_count`；
  - 输入参数为单个 `url` 字段；
  - 成功响应为 JSON 对象且包含计数字段，或为纯数字。
- 如果上游工具名、参数名或响应结构与此不符，需要根据实际工具 Schema 调整 `gateway.yaml` 的 `tool` / 参数映射以及 `index.mjs` 的解析逻辑；在此之前不宣称已通过真实调用验证。
