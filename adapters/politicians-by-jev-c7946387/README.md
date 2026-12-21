# Politicians by Jev 适配器

- 适配器 ID：`politicians-by-jev-c7946387`
- 上游：Politicians by Jev（仓库 `n8peace/politiciansbyjev`）
- 上游 MCP 地址：`https://politiciansbyjev.vercel.app/api/mcp`（Streamable HTTP）
- 上游工具：`ask_jev`、`list_politicians`。适配器只调用这两个工具，不调用任何写操作。

## 对象与地址

- `politicians-by-jev-c7946387@politician=<slug>`
  - 读取 `list_politicians`，按姓名生成稳定 slug 后定位；地址中的 ID 转换完全藏在实现内。
  - `data` 为上游返回的该政治家原始记录；若上游列表项只是字符串，则返回 `{ "name": "..." }`。
  - 示例：`politician=abraham-lincoln`，只有上游名单中确有该姓名时才可读取。
- `politicians-by-jev-c7946387@collection=all`
  - 返回完整政治家名单的引用集合，无分页（上游 README 描述为固定的 100 人名单）。
  - 每个条目形如 `{ "ref": "politicians-by-jev-c7946387@politician=...", "text": "姓名" }`。
- `politicians-by-jev-c7946387@model=<encodeURIComponent(question)>`
  - 这里的 model 对象是 Jev 针对一个问题的评选结果，不是可切换的模型清单。
  - 读取时调用 `ask_jev`，返回上游原始结果；若结果中识别出首选政治家且该人存在于名单，则附带 `links.topPick`，指向对应 politician 对象。
  - 示例：`model=Best%20president%20ever`（来自上游 README 的示例问题）。

## 搜索

搜索入口为 `gateway.search:politicians-by-jev-c7946387`。它把查询作为自然语言问题调用 `ask_jev`，同时读取 `list_politicians` 建立姓名到 ref 的映射，把结果中出现的政治家按“首选优先、其余按返回顺序”输出为 politician 引用。若名单读取失败或结果中匹配不到姓名，则返回一个可再次解析的 model 引用，文本为上游结果摘要。查询为空时返回 `validation` 错误，取消时返回 `aborted` 错误，上游失败返回 `api` 错误。

## 部署

将本扩展目录部署到 ASG。`gateway.yaml` 使用远端 Streamable HTTP 传输，不需要 npm 包或本地进程；两个源 `jev_ask`、`jev_list` 分别绑定同名上游工具，并都列入扩展 `politicians-by-jev-c7946387` 的 `mcp_sources`。运行环境需能访问 `politiciansbyjev.vercel.app`。

## 凭据要求

无需 API Key、OAuth 或其他凭据，文件中也没有任何实际凭据。上游对匿名调用实施每分钟 20 次的限制；`ask_jev` 会触发 Jev 对 100 位政治家的评分，延迟可能高于普通列表读取。按上游 README，`ask_jev` 在服务端使用 30 天共享答案缓存；从适配器角度它仍是查询工具。

## 未实测情况与假设

编写环境未连接上游进行实际调用。已知证据只明确了两个 MCP 工具名、MCP 地址和 JSON API 的 `question`/`q` 用法，未给出 MCP 工具的输入/输出 Schema。因此实现假设：

- `ask_jev` 接受 `{ "question": "..." }` 并返回对象；
- `list_politicians` 无需参数，返回的 `structuredContent` 或 JSON 文本中包含一个由含姓名字段的对象或命名字符串组成的数组；
- 姓名可生成 slug，列表是完整的固定名单，不存在需要翻页的遗漏。

实现会对这些结构做宽松提取，但若真实返回字段与上述假设不符，需按实际 Schema 调整解析逻辑。
