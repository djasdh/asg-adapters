# PromptData 适配器（promptdata-ec820bce）

## 上游

- 服务：PromptData 托管 MCP 服务 `dev.promptdata/mcp`，版本 `1.0.1`。
- MCP 地址：`https://mcp.promptdata.dev/mcp`，传输方式为 Streamable HTTP。
- 官网：`https://promptdata.dev`；仓库：`https://github.com/promptdata-dev/promptdata-skills`。
- 产品定位：按答案付费的 AI 可见性 API 与 MCP，覆盖 12 个 AI 平台，可查看答案、引用来源和品牌提及。

## 对外对象

- `promptdata-ec820bce@answer=<answer_id>`：读取一条答案。`id` 固定为请求中的答案 ID，其余上游字段原样保留。
- `promptdata-ec820bce@citation=<answer_id>~<position>`：读取某条答案所带引用列表中的一项，`position` 为零基位置。引用条目原样保留，并补充 `answerId` 与 `position`，同时通过 `links.answer` 关联回所属答案。

示例 `ans_01JABCDEF` 只表示 ID 格式，不代表上游已存在的记录。答案中的引用如果无法由答案对象直接取得，就不会生成引用地址。

当前不提供搜索能力：材料没有给出可验证的关键词检索工具及其输入 Schema。

## 部署与调用链

将 `gateway.yaml` 加入网关配置。网关会为原生工具 `get_answer` 建立一个仅适配器可用的 MCP 源 `promptdata_answer`，并在扩展 `promptdata-ec820bce` 下引用它。

适配器只调用一个只读工具：

```js
ctx.mcp.call("promptdata_answer", { answer_id: "<answer_id>" })
```

两种对象都会冷启动读取同一条答案，引用对象再从答案中解析指定位置，不依赖之前的搜索、工具列表或会话。

## 凭据与运行条件

- 上游说明该托管 MCP 使用浏览器 OAuth 登录，无需 API key；配置中没有写入任何实际凭据。
- 网关或其 MCP 客户端必须支持该端点的 OAuth 流程并保存授权会话。若运行环境只是普通 HTTP 转发器而不能完成 OAuth，读取会失败，适配器会把上游的认证错误归类为 `OBJECT_AUTH_REQUIRED`。
- 这是付费服务；本适配器只读，不调用购买、创建运行或其他可能消耗额度的写操作。

## 未实测与需核实项

- 本适配器未在真实 PromptData 账户上做过端到端实测。
- 任务节选没有列出 MCP 的 `tools/list` 和输入 Schema。代码与网关按 `get_answer` 工具、`answer_id` 参数编写；部署前应以实际工具清单为准，如有差异需同时修改 `gateway.yaml` 的 `tool` 和 `index.mjs` 中的 `SOURCE`、`ID_FIELD`。
- 响应解析支持 `structuredContent` 或文本 JSON，并兼容答案位于顶层、`answer` 字段或 `data` 字段的情况。引用列表按 `citations`、`sources`、`citation_sources` 的顺序查找。若真实响应结构不同，需调整解析逻辑。
- 未验证 OAuth 会话在具体网关中的配置方式；请按网关文档启用 MCP OAuth。
