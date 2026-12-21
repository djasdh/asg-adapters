# Shapers 适配器（shapers-f553c757）

## 上游与地址
- 平台：Shapers（MCP 注册名 `si.shapers/shapers`，仓库 `Luca-Blight/shapers-mcp`，revision `bfcd120e3986cd695e3dcc895bc636e62a28b3e4`）。
- 远端 MCP 地址：`https://mcp.shapers.si/mcp`，传输方式为 Streamable HTTP。
- 官方文档：`https://shapers.si/docs/mcp`。
- 业务定位：依据论文、专利、开源仓库等公开成果检索工程师与科学家，并为每个人物附带可核验的来源。

## 对象与地址
- `profile`：`shapers-f553c757@profile=<handle>`，官方 README 给出的真实示例为 `shapers-f553c757@profile=torvalds`。
- 解析时调用上游原生工具 `get_profile`，将上游返回的档案对象原样放入 `data`，不重写或拼接伪造数据。
- 关于任务目录中的 paper / patent：已知文档列出的能力是人物检索类接口（`get_profile`、`find_candidates`、`find_similar_projects` 以及免费的 `coverage` 端点等），论文与专利是人物档案中的公开证据条目，并没有可按独立 ID 冷启动读取的文档化工具。因此未声明独立的 `paper` / `patent` 对象，避免生成无法解析的引用；它们保留在 `profile` 的 `data` 中。

## 搜索
- 提供搜索引擎 `gateway.search:shapers-f553c757`，调用上游原生工具 `find_candidates`，把候选人转换为可解析的 `profile` 引用；无法识别 handle 的行会被丢弃，避免产生坏引用。
- 搜索结果文本压缩为单行，不包含换行。
- 检索需要有效凭据，且上游可能按次计费，价格与额度以 `https://shapers.si/pricing` 为准。

## 网关部署
- 将 `index.mjs` 与 `asg-extension.json` 放入扩展目录，并把 `gateway.yaml` 片段合并到网关配置。
- 两个源实例 `shapers_get_profile`、`shapers_find_candidates` 均直连远端 `https://mcp.shapers.si/mcp`，分别绑定原生工具 `get_profile`、`find_candidates`。
- 凭据要求：设置环境变量 `SHAPERS_API_KEY`，网关通过 `X-API-Key` 请求头发送；不要把密钥写入配置文件。上游也支持 OAuth 登录，但当前网关片段只配置了静态 API key 头，OAuth 需要网关支持交互式登录后另行配置。
- 未设置凭据或额度不足时，`resolve` 会抛出带 `OBJECT_AUTH_REQUIRED` / `OBJECT_PAYMENT_REQUIRED` 的错误，`search` 返回 `{ok:false}` 及原因。
- 适配器只读，只调用读取类工具，不执行写操作。

## 未实测说明
- 本适配器在无凭据环境下编写，未对线上端点进行真实调用验证。
- 入参字段依据 README 与 x402 端点说明推断：`get_profile` 使用 `{profile: <handle>}`，`find_candidates` 使用 `{query: <关键词>}`；返回结构按 `structuredContent` 或文本 JSON 做宽松解析。若上游实际 Schema 与推断不同，需要调整 `index.mjs` 中的调用参数与字段提取逻辑。
- 搜索结果提取兼容 `candidates`、`results`、`items` 等常见字段，真实响应字段未验证。
