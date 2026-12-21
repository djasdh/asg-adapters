# Tsoden SEO 与 AEO 账户适配器

- 适配器 ID：`tsoden-seo-aeo-92c5fcd8`
- 平台：Tsoden SERP Checker / Tsoden SEO & AEO（`https://serp.tsoden.ai/mcp`）
- 身份区分：平台名称仅用于说明上游来源；所有引用、manifest 与网关扩展键均使用上述适配器 ID。

本适配器只提供只读业务能力，不创建项目、不添加关键词、不启动排名或 AI 回答检查，也不读取文章草稿。

## 业务输入与输出

### 1. 搜索：Tsoden 已连接项目

- 搜索 ID：`gateway.search:tsoden-projects`
- 输入：`query`，按空白分词；每个词都必须出现在项目名称或项目域名中。`options.recallLimit` 控制候选数，默认 10，最大 50。
- 输出：候选数组，每项为 `{ ref, text }`。`text` 是单行项目名称与域名；`ref` 指向该项目的 `answer` 对象。
- 空查询返回空候选，不列出全部项目。
- 该搜索只在 `list_clients` 返回的当前账户项目上做本地名称/域名筛选，不搜索关键词、排名、回答原文或账户用量。

### 2. `user` 对象

- 地址：`tsoden-seo-aeo-92c5fcd8@user=account`
- 输入：固定地址，无参数。
- 输出：`get_account` 的原始结果，表示当前授权账户的套餐与本期剩余用量。
- 不依赖搜索或会话，已知地址即可直接读取。

### 3. `answer` 对象

- 地址：`tsoden-seo-aeo-92c5fcd8@answer=<项目域名或项目名称>`
- 项目标识必须 URL 编码；域名比较会忽略大小写、`http(s)://`、`www.`、路径与末尾点。
- 中间转换：先调用 `list_clients`，按规范化域名精确匹配；无域名命中时再按规范化项目名称精确匹配。只有唯一命中才继续。
- 输出：`get_answer_engine_visibility` 的原始结果，表示该项目的 AI 回答引擎可见性概览。
- 不返回单个提示词的回答原文；证据中未给出可验证的逐条回答读取参数，因此未实现该能力。

### 4. `search-result` 对象

- 地址：`tsoden-seo-aeo-92c5fcd8@search-result=domain:<项目域名>;keyword:<关键词>`
- 关键词必须 URL 编码；例如 `rank%20tracker`。
- 中间转换：先按域名唯一定位项目，再调用 `get_top_movers`；随后在响应中递归查找带 `keyword`、`query`、`term` 或 `keyword_text` 字段的记录，对关键词做忽略大小写和多余空白的精确匹配。
- 输出：匹配到的原始变动条目，并提供 `links.answer` 指向该项目的 AI 回答可见性。
- 该对象仅表示最近两次已完成排名检查之间“发生变动”的关键词，不是任意关键词的当前排名；未发生变动时返回 `OBJECT_NOT_FOUND`。

## 上游工具与转换汇总

| 上游工具 | 使用位置 | 作用 |
|---|---|---|
| `list_clients` | 搜索、`answer`、`search-result` | 获取当前账户项目，用于候选搜索和项目唯一解析 |
| `get_account` | `user` | 读取账户、套餐与剩余用量 |
| `get_answer_engine_visibility` | `answer` | 读取指定项目的 AI 回答可见性概览 |
| `get_top_movers` | `search-result` | 读取项目最近两次排名检查间的变动条目 |

上游响应优先取 `structuredContent`；没有时解析 `content` 中的文本 JSON；非 JSON 文本包装为 `{ text }`。`list_clients` 识别数组，或 `clients`、`projects`、`items`、`results`、`data` 中的数组。项目标识依次取 `id`、`client_id`，调用下游工具时作为 `client_id` 传入。调用者不需要先读取内部 ID。

## 错误

- `OBJECT_INVALID_REF`：地址格式错误、项目标识编码错误，或项目名称/域名命中多个项目。
- `OBJECT_NOT_FOUND`：项目不存在，或变动记录中没有该关键词。
- `OBJECT_AUTH_REQUIRED`：上游返回未授权、OAuth 登录、令牌失效或 HTTP 401 类错误。
- `UPSTREAM_ERROR` / `UPSTREAM_INVALID_RESPONSE`：上游工具错误或响应无法按要求解析。

搜索失败返回 `{ ok: false, latencyMs, error: { kind: 'api', message } }`。

## 部署与凭据

将 `index.mjs`、`asg-extension.json` 和 `gateway.yaml` 片段部署到网关。`gateway.yaml` 为四个原生工具分别绑定独立的私有 MCP 实例，均指向远端 Streamable HTTP 服务 `https://serp.tsoden.ai/mcp`。

该服务需要 Tsoden SERP Checker 账户及 OAuth 2.1 授权。网关需把有效访问令牌放入环境变量 `TSODEN_MCP_AUTHORIZATION`，值形如 `Bearer <access_token>`；不要把令牌写入 YAML 或仓库。令牌过期或未配置时，读取会返回 `OBJECT_AUTH_REQUIRED`。适配器本身不执行 OAuth 授权流程，也不保存密码。

## 示例与未实测说明

示例地址是可直接使用的地址格式，但都需要已授权账户中存在相应项目；`serp.tsoden.ai` 是被审计/被跟踪的示例域名，不保证位于每个账户的项目列表中。`rank tracker` 取自上游仓库的技能测试提示，不保证在当前账户最近两次检查中发生变动。

任务材料未提供任何工具的参数 Schema 或完整响应 Schema。以下部分依据工具命名与文档描述实现，尚未用真实账号实测：

- `get_answer_engine_visibility` 与 `get_top_movers` 的项目参数按仓库的 snake_case 风格假定为 `client_id`。
- 项目标识字段假定为 `id` 或 `client_id`。
- `get_top_movers` 的记录结构未给出，采用对 `keyword`、`query`、`term`、`keyword_text` 的兼容提取。
- `list_clients` 的数组容器与文本/结构化响应形式未实测。

未执行真实 OAuth 登录、未调用远端工具、未验证配额与错误文案；也未实测网关对 `Authorization` 环境变量注入的具体行为。若线上 Schema 与上述假定不符，应按实际工具 Schema 调整参数映射，而不是猜测 ID 或绕过项目唯一匹配。
