# jumi-games-aa2276cc

Jumi Games 只读单源适配器。平台身份是 ASG，适配器身份是 `jumi-games-aa2276cc`；对外只暴露业务对象 `game` 与 `answer`，以及一个游戏搜索入口。

## 业务输入

### 搜索

- 入口：`gateway.search:jumi-games-aa2276cc`
- 输入：查询词 `query`，可包含空格分隔的多个关键词；`options.recallLimit` 控制最多返回多少条候选。
- 行为：读取上游完整游戏列表，按 slug、标题、描述、标签等字段做本地匹配和排序。
- 输出：`results[]`，每项包含可直接传给对象解析器的 `ref`（形如 `jumi-games-aa2276cc@game=fishing`）和单行 `text`。

### 对象读取

- `jumi-games-aa2276cc@game=<slug>`：读取指定 slug 的游戏条目。
- `jumi-games-aa2276cc@answer=<game-slug>`：读取该游戏对应的答案记录。
- 地址格式不合法时抛出 `OBJECT_INVALID_REF`；对象不存在时抛出 `OBJECT_NOT_FOUND`；上游要求额外凭据时抛出 `OBJECT_AUTH_REQUIRED`。

## 输出

### game

返回 `{ type: "game", data }`。`data` 保留上游游戏条目的原始字段，并补充规范化的小写 `slug` 字段。`slug` 是后续答案对象和搜索引用的稳定标识。

### answer

返回 `{ type: "answer", data, links }`。`data` 保留上游答案响应并确保带有 `game` 字段（所属游戏 slug）。`links.game.ref` 指向对应的 `game` 对象，便于 Agent 关联读取。适配器不会预取或展开其他对象。

## 上游工具与中间转换

上游为远端 Streamable HTTP MCP：

- URL：`https://jumi-mcp.catjimmy.workers.dev/mcp`
- 服务器名：`io.github.jumi-games/jumi-games`
- 说明：18 个工具、无需 API key。

本适配器绑定的原生工具如下：

| 私有 source 键 | 上游工具 | 用途 | 参数 |
| --- | --- | --- | --- |
| `jumi_list_games` | `list_games` | 搜索、游戏冷启动定位 | `{}` |
| `jumi_get_answer` | `get_answer` | 按游戏读取答案 | `{ "game": "<slug>" }` |

中间转换全部在 `index.mjs` 中完成：

1. 通过 `ctx.mcp.call` 调用上游，检查 `isError`，优先读取 `structuredContent`，否则解析文本内容中的 JSON。
2. 从上游列表响应中识别数组字段（兼容 `games`、`items`、`results`、`list`、`data` 及嵌套形式），并把数组项规范化为带小写 `slug` 的游戏对象。
3. 游戏对象通过完整游戏列表的精确 slug 匹配定位，不读取首项、不做模糊替代。
4. 答案对象先确认游戏 slug 存在于列表中，再以 `{ game: slug }` 读取答案；如果上游返回包装对象，则保留原字段并补齐所属 `game`。
5. 搜索只在适配器内部对已读取的列表做过滤和排序，不向上游提交关键词，也不产生额外写入。

没有把上游工具逐个暴露为业务能力；调用者只需要搜索或拼出对象 ref，不必先取内部 ID。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入适配器扩展目录，`README.md` 一并保留。
2. 网关配置合入 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段。`extensions` 键严格为 `jumi-games-aa2276cc`。
3. 远端 MCP 无需本地进程或 npm 包，网关通过 HTTP 直接连接上述 URL。
4. 入口文件为单文件 ESM，无第三方依赖，运行环境需支持 `fetch` 和 ESM。

## 凭据要求

公开说明称该 MCP 无需密钥，因此 `gateway.yaml` 未配置任何认证头或环境变量占位符。若上游后续开启鉴权，应在对应 source 的 `transport.headers` 中使用 `Authorization: "env:变量名"` 形式，不要把实际密钥写入仓库。

## 未实测情况

本包未在真实 ASG 网关中联网执行，也未实际完成上游 `tools/list` 与工具调用验证。上游工具名及参数约定依据 MCP 注册表和仓库公开的 game/answer 业务语义编写；部署前应核对上游实际工具清单，重点确认 `list_games`、`get_answer` 的名称，以及 `get_answer` 是否确实接收 `game` 参数。如果上游实际字段或参数不同，只需调整 `gateway.yaml` 的 `tool` 与 `index.mjs` 中对应的调用参数，对象地址和对外结构无需改变。
