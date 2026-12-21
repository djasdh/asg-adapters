# citation-dialogue-fbb5b7db

## 身份与范围

- 适配器 ID：`citation-dialogue-fbb5b7db`。
- 上游平台身份：Citation Dialogue / 文献对话，Zotero 插件 `0.3.1`，其本机 MCP 服务用于读取当前 Zotero 文献对话图谱。
- 本适配器只暴露只读业务能力：搜索已加载候选论文，以及按引用地址读取指定论文对象。平台身份与适配器 ID 分开，不把上游工具逐个照搬为业务能力。
- 本包只声明 `citation` 对象；`note` 不对外声明。原因是上游只有 `save_note` 写入工具，没有读取已保存笔记的 MCP 工具，而本适配器被要求只通过 `ctx.mcp.call` 只读访问上游。不能把写入调用包装成读取能力，也不应伪造笔记数据。

## 业务输入与输出

### 1. 搜索能力 `gateway.search:citation-dialogue-fbb5b7db`

业务输入：

- `query`：必填字符串，按标题、作者、年份或 DOI 等内容匹配。
- `options.recallLimit`：可选召回数量，本适配器限制为 `1..100`，未提供时为 `20`。
- `options.signal`：由运行时传入；上游 MCP 调用不接收取消参数，适配器不额外伪造取消行为。

业务输出：

- 成功时返回 `{ ok: true, latencyMs, results: [{ ref, text }] }`。
- 每个 `ref` 都是可直接交给 `citation` 对象读取的地址。
- `text` 为单行摘要，含标题、作者、年份、被引数、DOI、库内/库外与本地 PDF 状态等可用字段，不包含换行。
- 失败时返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。

搜索范围限制：

- 上游 `list_candidates` 只对当前已加载图谱的节点排序和筛选，不是 OpenAlex 全库检索，也不是 Zotero 全库检索。
- 本适配器固定使用 `scope: "all"`、`sort: "citations"`、`offset: 0`，以便同时覆盖库内、库外和缺少本地 PDF 的已加载节点。
- 累计被引可能缺失、合并错误或滞后，不代表论文质量。

### 2. 对象 `citation`

引用语法：

```text
citation-dialogue-fbb5b7db@citation=<graphId>/<encodedPaperId>
```

- `graphId` 和 `paperId` 都经过 `encodeURIComponent` 编码，再由 `/` 分隔。
- 业务输入是完整引用地址；调用者不需要先读取内部图谱 ID 或论文 ID。
- 已知引用地址可以冷启动读取，不依赖之前的搜索、会话或对话状态；但上游本身要求 Zotero 正在运行、文献对话图谱保持打开、本机 AI 连接已启用。

业务输出：

- `type` 固定为 `citation`。
- `data` 包含：
  - `graph_id`：图谱 ID；
  - `paper_id`：请求读取的论文 ID；
  - `paper`：上游返回的论文节点元数据；
  - `neighbours`：当前图谱内与论文直接相连的已加载引用边，方向为 `citing -> cited`；
  - `edgeDirection`：上游声明的方向。
- 顶层 `links` 为每个已加载邻居提供关系名和可解析引用，例如 `refs_1`、`cites_1`。这些链接只表示当前图谱内已观察到的引用，不对未载入节点做预取，也不把引用解释为支持、批评或理论传承。
- 无匹配论文时抛出带 `OBJECT_NOT_FOUND` 的错误；地址格式错误抛出 `OBJECT_INVALID_REF`；本机连接未启用、连接文件无效或凭据失效时抛出 `OBJECT_AUTH_REQUIRED`。

## 上游工具与中间转换

| 业务能力 | 上游工具 | 中间转换 |
|---|---|---|
| 对象 `citation` 读取 | `get_paper` | 解析并解码引用地址中的 `graphId` 与 `paperId`；传入 `graph_id`、`paper_id`；解析 MCP 文本 JSON；把论文、邻居和方向整理为对象数据；从 `neighbours` 生成 `links`。 |
| 搜索 | `list_graphs`、必要时 `get_graph`、`list_candidates` | 先读取图谱列表；只有一个图谱时直接使用其 ID；有多个图谱时调用 `get_graph` 取得当前默认图谱的 `graphID`；随后用该 ID 调用 `list_candidates(query, scope=all, sort=citations)`；把 `papers` 行转换为引用地址和单行文本。 |
| 错误识别 | 各只读工具的 MCP 错误文本 | 将“AI 连接未启用/连接凭据失效/连接文件配置错误”等映射为 `OBJECT_AUTH_REQUIRED`；将“论文不在当前图谱/未打开图谱”等映射为 `OBJECT_NOT_FOUND`；其余作为普通读取错误抛出。 |

未使用的上游工具：

- `status`：不直接提供业务对象，未绑定。
- `expand_paper`：会修改当前图谱并访问 OpenAlex 分页，不是只读对象读取，未绑定。
- `save_note`：写入 Obsidian 或 Notion，本适配器只读，未绑定。

## 部署

1. 准备 Zotero 9.0.x 与 Citation Dialogue `0.3.1` 插件。上游 README 说明其为 Zotero 9 插件，且已在 macOS Zotero 9.0.6 上实测；其他系统由上游说明为尚未实机验证。
2. 在 Zotero 中打开一个文献对话图谱，并在“笔记与 AI”中启用本机 AI 连接。仅启用读取即可；不需要启用 AI 写笔记。
3. 从插件界面取得当前设备生成的 `mcp-connection.json` 路径。该文件由 Zotero 写入其数据目录下的 `citation-dialogue/` 中，权限应保持仅当前用户可读。
4. 从上游固定版本发布包取得 MCPB：
   `https://github.com/6forwater29/citation-dialogue/releases/download/v0.3.1/citation-dialogue-0.3.1.mcpb`
   解压后，其服务入口为 `server/server.mjs`。本部署示例将其放在 `/opt/citation-dialogue/`，即 `/opt/citation-dialogue/server/server.mjs`。
5. 将本机 `mcp-connection.json` 放到网关可读的位置，例如 `/opt/citation-dialogue/mcp-connection.json`；或者调整 `gateway.yaml` 中四个 stdio 实例的 `--connection` 参数指向真实路径。
6. 网关运行环境需要 Node.js 20 或更新版本，且能启动 `node`。上游发布包未提供可公开安装的 npm 包，因此 `gateway.yaml` 使用解压后的 MCPB 服务入口，而不是猜测一个 npm 包名。
7. 保持 Zotero 运行、图谱打开、本机 AI 连接启用。重新启用 AI 连接会轮换令牌，需要同步更新网关读取的连接文件。

## 凭据要求

- 本包不包含任何实际凭据。
- 上游 MCP 服务通过 `mcp-connection.json` 中的本机 bearer 令牌访问 `127.0.0.1` 上的 Zotero 回路桥。该文件是个人连接凭据，不得提交到仓库、写入日志或随安装包分享。
- 连接文件必须由当前 Zotero 实例生成；不要手工伪造令牌或复用他人的连接文件。
- 本适配器不读取、不传递 Notion 令牌，也不使用 OpenAlex API key；它只读取插件已经载入的图谱数据。上游插件自身对 OpenAlex 的可选配置与本适配器无关。

## 未实测情况与已知限制

- 本适配器未在真实 Zotero 9 实例、真实 Citation Dialogue 插件进程和真实 `mcp-connection.json` 上执行联调；实现依据任务提供的上游 MCP 服务源码、工具 Schema 和插件桥接代码。因此未实测以下项目：真实 `get_paper` 返回结构、真实 `list_candidates` 过滤结果、真实图谱 ID 格式、网关 stdio 启动、Zotero 密码/连接文件权限以及多图谱时的默认图谱选择。
- 上游 README 自述在 macOS Zotero 9.0.6 上做过插件自测，但该自测不等同于本适配器在网关中的实测；其他操作系统上游也标注为尚未实机验证。
- 引用地址示例使用格式完整的图谱内论文地址；它只有在对应图谱已打开且该论文已载入图谱时才能成功读取。由于图谱和论文 ID 是用户本机动态标识，无法在静态清单中保证任一示例对每个部署都直接命中现有数据。
- 搜索只能覆盖当前已加载图谱；不能搜索未载入图谱、未打开图谱或整个 OpenAlex。没有全文读取、PDF 下载或自动扩展图谱能力。
- 上游没有已保存笔记的读取接口，因此不提供 `note` 对象；AI 写笔记能力在本适配器中被有意排除。
- 多图谱同时打开时，搜索需要额外调用 `get_graph` 确定当前默认图谱，可能读取较大的图谱快照并增加延迟。
- 若 Zotero 未运行、图谱已关闭、AI 连接未启用、连接文件过期或网关无法访问解压后的服务入口，读取会失败；错误可能表现为连接中断或 `OBJECT_AUTH_REQUIRED`，而不是业务对象数据。
