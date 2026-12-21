# memecub 表情包适配器

适配器 ID：`memecub-bfdbda44`。

## 上游与地址

- 上游：memecub，仓库 `liyupi/memecub`，MCP 服务地址 `https://memecub.com/mcp`，使用 Streamable HTTP 远端传输。
- 公开网站：`https://memecub.com/`。
- 网关只绑定两个只读原生工具：`search_memes`（搜索表情包）和 `list_categories`（列出分类）。
- 未接入 `match_article`、`generate_meme`：前者需要密钥并会消耗额度，后者是生成型操作且需要密钥，均不属于只读查询范围。也未使用 `get_meme`，因为现有材料没有给出其参数和返回 Schema。

## 对象与搜索

### `meme=<encodeURIComponent(query)>/<rank>`

- 这是按关键词搜索后，该次查询中的第 `rank` 个结果。`rank` 从 1 开始，例如 `memecub-bfdbda44@meme=facepalm/1`、`memecub-bfdbda44@meme=%E6%97%A0%E8%AF%AD/1`。
- 解析时会重新调用 `search_memes`，不依赖之前的搜索、会话或缓存；因此可以冷启动读取。
- 搜索结果顺序可能随上游数据变化，同一个名次对应的是“当前该查询的第 N 个结果”，并非永久不变的数据库主键。
- 返回的 `data` 是上游搜索列表中的原始条目对象；若名次超出当前结果数，返回 `OBJECT_NOT_FOUND`。

### `categories=all`

- 调用 `list_categories` 并原样返回分类数据，返回类型为 `category`。地址本身不依赖任何参数。

### 搜索

注册搜索入口 `gateway.search:memecub-bfdbda44`。搜索时调用 `search_memes`，参数为 `{ query }`，结果条目转换为 `meme=<编码后的查询词>/<名次>` 引用，文本取标题、描述、标签、链接等可用字段并压成单行。

## 部署

- 将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 交给 ASG 0.6.2 网关；`gateway.yaml` 把两个原生工具分别绑定到各自的上游 MCP 源，并挂到扩展 `memecub-bfdbda44`。
- 不需要本地进程或额外依赖，只需网关能够访问 `https://memecub.com/mcp`。

## 凭据要求

- 按上游 README，匿名即可调用搜索，限额为每个 IP 每天 20 次；默认配置不带任何凭据。
- 如需使用账户额度，可自行在网关为两个源添加 `Authorization: Bearer env:MEMECUB_API_KEY`，密钥只能通过环境变量注入，不要写入文件。
- 未配置 `match_article` 和 `generate_meme`，不需要它们的密钥或额度。

## 未实测与边界说明

- 本次交付未联网实测 `search_memes`、`list_categories` 的真实输入 Schema、返回字段和限额行为；实现只依据所给 README 中的工具名称、用途和查询样例。
- 响应解析优先读取 `structuredContent`，否则读取文本内容并解析 JSON；搜索列表兼容顶层数组以及 `results`、`memes`、`items`、`data` 字段。若真实上游结构不同，适配器会明确返回解析错误，而不是伪造结果。
- 上游检索结果的具体字段名未在材料中完整列出；搜索文本会从常见字段中提取，字段缺失时回退为条目的紧凑 JSON 文本。
- 所有操作均为只读，不调用写工具，不生成或修改任何表情包。
