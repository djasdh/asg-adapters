# Timeline: Trips & Places 适配器

## 上游与地址

- 上游：`place.timeline/timeline`，即 **Timeline: Trips & Places**（`timeline.place`）。
- 远端 MCP 地址：`https://timeline.place/mcp`，传输类型为 Streamable HTTP。
- 适配器 ID：`timeline-trips-places-a77a7624`。
- 上游仓库：`https://github.com/marcelmarais/timeline-mcp`，固定修订 `07c4710c6ed5b05060a20db0860d6f09f9e3cf16`。

## 提供的能力

本适配器只读，使用以下上游工具：

| 网关实例 | 上游工具 | 对应对象或能力 |
| --- | --- | --- |
| `timeline_trips_places_get_current_location` | `get_current_location` | `location=current` |
| `timeline_trips_places_list_saved_places` | `list_saved_places` | `place=saved` |
| `timeline_trips_places_search_visits` | `search_visits` | `event=<查询词>` 与搜索入口 |

地址示例：

- `timeline-trips-places-a77a7624@location=current`
- `timeline-trips-places-a77a7624@place=saved`
- `timeline-trips-places-a77a7624@event=coffee`
- `timeline-trips-places-a77a7624@event=Trader%20Joe%27s`

`search_visits` 的已知参数为 `query`，以及可选的 `from`、`to`、`limit`。`event` 地址只编码查询词；解析时固定使用 `limit: 20`，不携带日期范围。搜索结果入口每次查询返回一个引用，指向本次查询的完整文本结果，不把纯文本结果拆分成多个访问记录对象。这是当前文档证据下的保守实现，不代表上游存在稳定的单条访问记录查询接口。

### 未暴露的工具

- `get_day`、`get_visits`、`list_place_choices`：材料未给出其参数名和结构，未做猜测。
- `add_note`、`choose_place`、`choose_travel`：写操作，按只读要求不暴露。
- `stop.arrived`、`stop.left`：上游推送事件，不是可按引用冷启动读取的 MCP 工具，未作为对象暴露。
- 笔记（Note）没有独立读取工具，不能形成可解析引用。

## 数据形态

上游说明其读工具返回纯文本，以便模型直接引用停留记录。因此 `location`、`place`、`event` 对象的 `data.text` 保存上游原始文本；`event` 额外保存解码后的 `query`。适配器不会把纯文本伪造成结构化字段或虚构 ID。搜索结果入口的 `text` 会折叠为单行，以满足搜索单行候选项要求；对象读取仍返回原始文本。

## 凭据与授权要求

- 该上游没有可用的公开无凭据数据；所有读取工具都需要用户的 Timeline 数据授权。
- 按上游文档，用户需在 Timeline iPhone App 中启用 **Settings › Agents**（需要 Timeline Pro），并在 MCP 客户端通过 **OAuth 2.1** 使用同一 Apple 或 Google 账号登录。
- `gateway.yaml` 未写入任何实际凭据，也未配置静态 `Authorization` 头。部署网关需要能够完成或透传上游 OAuth 授权；若网关不支持自动 OAuth，需在网关侧安全注入令牌，不得把令牌提交到本仓库。
- 未授权时，上游调用返回的错误可能表现为普通工具错误；适配器会根据错误文本尝试标记 `OBJECT_AUTH_REQUIRED`，但这不能替代网关的 OAuth 流程。

## 部署

将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 放入 ASG 扩展目录。扩展段键名采用符合网关键名限制的 `timeline_trips_places_a77a7624`，而扩展清单中的 `id` 保持任务给定的 `timeline-trips-places-a77a7624`。无需安装 npm 依赖；远端传输由网关发起。

## 未实测情况与限制

- 未对 `https://timeline.place/mcp` 做真实联网调用，未验证 OAuth 登录、账号共享开关或 Timeline Pro 状态下的实际响应。
- 未获得 `get_current_location`、`list_saved_places`、`search_visits` 的完整输出 Schema；实现仅依据文档中的“纯文本返回”和 `search_visits` 的已知参数编写。若上游实际返回 `structuredContent` 而无文本内容，适配器会将其序列化为 `text`。
- 未验证网关是否自动执行 OAuth 2.1；若网关仅在建立 MCP 会话时要求静态头，需要在部署侧补充令牌注入配置。
- `search_visits` 的返回是一段文本，适配器无法可靠拆分为多条独立命中，因此搜索入口只返回一个引用；该引用可独立冷启动读取，并重新调用同一上游工具。
