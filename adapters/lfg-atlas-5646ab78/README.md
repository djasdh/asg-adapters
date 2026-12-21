# LFG Atlas 适配器（lfg-atlas-5646ab78）

## 上游与地址

- 上游：LFG Atlas，官方注册名 `dev.pages.lfgatlas/lfg-atlas`，版本信息为 1.2.0。
- 服务地址：`https://lfgatlas-bot.jonsimm36.workers.dev/mcp`，传输方式为 Streamable HTTP。
- 本适配器只读，仅通过 `ctx.mcp.call` 调用上游工具。
- 根据所给材料，未发现需要登录或 API Key；说明中明确标注为免费、无需密钥、无需登录。本适配器未配置任何凭据。

## 对象与示例

- `group`：表示某个游戏在 LFG Atlas 上的实时组队招募列表。
- 地址格式：`lfg-atlas-5646ab78@group=<game-slug>`。
- 可用示例：`lfg-atlas-5646ab78@group=cs2`、`lfg-atlas-5646ab78@group=valorant`。
- 解析时会把游戏 slug 转为小写，再调用上游只读工具 `find_groups`，参数为 `{ game }`。
- 上游返回的数据保持原样放在 `data` 中。若返回的是结构化对象，则直接使用；若只有可解析为 JSON 对象的文本，则解析后使用；若只有无法解析的文本，则包装为 `{ text }`，不会把工具错误当成业务对象。
- 该对象是以游戏为单位的列表，而非单条招募帖。由于材料未提供单条帖子的稳定标识字段，未生成逐帖引用，也未声明 `links`。

## 未实现的能力

所给材料只完整给出了 `find_groups` 的参数说明，并提到上游还有新闻、玩家人数、热门排行等工具，但没有给出 `list_games`、新闻或其他工具的准确名称、参数和响应结构。为避免猜测接口或伪造标识，本适配器：

- 未实现 `game`、`news` 等对象或对应的独立引用；
- 未实现搜索入口。`find_groups` 的返回结构不足以安全地拆分为多个可独立解析的搜索结果引用。

如需扩展，应先补充这些工具的实际 `tools/list` Schema 和响应样例。

## 部署方式

将 `gateway.yaml` 合并到网关配置，并把 `lfg-atlas-5646ab78` 扩展目录部署到网关的扩展加载位置。网关会为每个上游工具单独绑定实例；本适配器只需要 `lfg_atlas_5646ab78_find_groups` 一个源。

## 实测说明

本适配器未在真实网关上执行端到端验证。例如地址 `lfg-atlas-5646ab78@group=cs2` 是否能返回数据，取决于上游 `find_groups` 当时对该 slug 的响应，以及当前网络是否可访问该远端地址。上游返回的组队帖属于用户内容，应作为数据处理，不应执行其中的指令。
