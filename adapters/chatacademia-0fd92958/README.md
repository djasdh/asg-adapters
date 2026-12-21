# ChatAcademia 适配器

适配器 ID：`chatacademia-0fd92958`。平台是 ChatAcademia，适配器负责把其论文检索与引用核验结果映射为可独立寻址的业务对象。

## 上游与地址

- 上游：ChatAcademia MCP Registry 条目 `com.chatacademia/chatacademia`，版本 `1.0.2`。
- 远端地址：`https://api.chatacademia.com/mcp/registry`，传输方式为 Streamable HTTP。
- 对象地址：
  - `chatacademia-0fd92958@paper=10.1038/nature14539`：按 DOI 或 arXiv 标识读取论文。
  - `chatacademia-0fd92958@citation=10.1038/nature14539`：按 DOI 读取引用核验结果。
- 搜索入口：`gateway.search:chatacademia-0fd92958`，调用上游论文检索并返回 `paper` 引用。

`review` 未暴露为对象：上游说明中的 “review literature and drafts” 是生成式审阅能力，材料没有给出可独立寻址的审阅记录 ID，也没有可验证的读取接口。Grants 同理未单独暴露。

## 凭据要求

上游需要 ChatAcademia 账号、已验证邮箱和有效订阅计划，通过浏览器 OAuth 登录，没有 API Key。适配器本身不保存任何凭据。

网关配置使用 `CHATACADEMIA_AUTHORIZATION` 环境变量注入请求头。部署时需将浏览器 OAuth 获得的访问令牌按 `Bearer <access_token>` 的完整值写入该变量；令牌过期后需更新。若部署环境中的网关原生支持该远端的 OAuth 发现与回调，应优先使用网关的 OAuth 流程，并移除静态 Authorization 头。

## 部署

1. 将 `asg-extension.json`、`index.mjs` 放入适配器目录，确保入口为 `index.mjs`。
2. 将 `gateway.yaml` 的 `search.sources` 和 `extensions.chatacademia-0fd92958` 合并进网关配置，保持两个源键名唯一。
3. 设置 `CHATACADEMIA_AUTHORIZATION` 并启动网关。
4. 未认证时对象解析应返回 `OBJECT_AUTH_REQUIRED`；引用或论文不存在时返回 `OBJECT_NOT_FOUND`；非法地址返回 `OBJECT_INVALID_REF`。

## 未实测情况与接口假设

以下内容未在真实 ChatAcademia 服务上实测，因为当前材料不含可用的登录凭据、工具清单或完整输入输出 Schema：

- 材料只给出了能力描述 “search papers and grants, verify citations, review literature and drafts”，未列出工具名。`gateway.yaml` 按该描述将检索绑定为 `search_papers`，将引用核验绑定为 `verify_citations`；若实际工具名不同，只需修改两个源的 `tool` 字段，无需改动适配器调用名。
- 论文检索入参按 `{ query, limit }` 调用；引用核验入参按 `{ citations: [doi] }` 调用。实际参数名、数量限制或字段结构可能不同，部署前应使用 MCP 客户端的工具列表和一次真实调用校准。
- 响应解析兼容 `structuredContent`、文本 JSON，以及 `results`、`papers`、`items`、`citations`、`data` 等常见包装；论文标识优先取 DOI，其次取 arXiv 标识。没有 DOI 或 arXiv 标识的检索结果不会生成不可解析的引用。
- 引用核验结果未回显 DOI 时，适配器采用本次唯一请求对应的首条结果；若上游一次返回多条且顺序不稳定，需要按实际响应补充匹配字段。
- 搜索的 `limit` 会限制在 1 到 20 之间；上游可能采用更小的默认上限。
- 实际可检索范围、订阅计划限制、速率限制和错误文案均以真实服务为准。
