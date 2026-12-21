# LinkMCP 托管 LinkedIn 适配器

适配器 ID：`linkmcp-hosted-linkedin-868b1d60`。上游为 LinkMCP 托管的远程 MCP 服务，传输方式为 Streamable HTTP，端点使用 `https://app.linkmcp.io/api/mcp?ref=mcp-registry`。

本适配器只暴露只读业务能力：一次人物搜索返回候选，一次对象读取返回个人资料、公司或当前授权用户。写操作（发消息、发邀请、发帖、评论、表态等）均未接入。搜索后续页、帖子、邮箱、职位等关联数据不预取，也不由本适配器组合。

## 业务输入与输出

### 1. 人物搜索

- 业务输入：查询词 `query`，必填；可选地点 `options.location`；`options.recallLimit` 控制返回候选数，默认 10，最大 50。
- 业务输出：`{ ok, latencyMs, results }`，每项为 `{ ref, text }`。`ref` 指向 `profile` 对象，可直接冷启动读取；`text` 为单行候选人摘要。
- 上游工具：`linkedin_search_people`，参数为 `keywords`，有地点时增加 `location`。
- 中间转换：调用上游后递归查找带 LinkedIn `/in/` 主页 URL 的记录，按 URL 去重并限制数量，将主页 URL 编码进 `profile=<...>` 引用。上游没有返回文档化的完整响应结构时，代码兼容常见的结果字段名 `profileUrl`、`profile_url`、`publicProfileUrl`、`linkedinUrl`、`url`、`profileLink`，并提取 `name`、`headline`、`title`、`company`、`location` 等摘要字段。

### 2. 读取个人资料 profile

- 地址：`linkmcp-hosted-linkedin-868b1d60@profile=<URL 编码的 LinkedIn /in/ 个人主页 URL>`。
- 业务输入：`profile` 对象引用中的主页 URL，解码并规范为 `https://www.linkedin.com/in/<slug>`。
- 业务输出：`{ type: "profile", data }`，`data` 为上游 `linkedin_get_profile` 返回的原始资料对象。
- 上游工具：`linkedin_get_profile`，参数为 `identifier`，值为规范化后的主页 URL。
- 中间转换：只做 URL 解码、必填校验、去掉查询参数和末尾斜杠并统一域名；不提取或猜测任何上游未返回的字段，也不预取该人的帖子、公司、邮箱或人脉。

### 3. 读取公司 company

- 地址：`linkmcp-hosted-linkedin-868b1d60@company=<URL 编码的公司 URL、slug 或 ID>`。
- 业务输入：`company` 对象引用中的公司标识，解码后非空即可；支持上游文档给出的公司 URL、slug 或 ID。
- 业务输出：`{ type: "company", data }`，`data` 为上游 `linkedin_get_company` 返回的原始公司对象。
- 上游工具：`linkedin_get_company`，参数为 `identifier`。
- 中间转换：只做 URL 解码和非空校验。如果上游返回数组（多个候选），适配器抛出 `OBJECT_AMBIGUOUS`，不会擅自选择第一项；调用方应改用更精确的公司 URL 或 slug。

### 4. 读取当前用户 user

- 地址：`linkmcp-hosted-linkedin-868b1d60@user=me`，唯一单例。
- 业务输入：无业务参数。
- 业务输出：`{ type: "user", data }`，`data` 为上游 `linkedin_who_am_i` 返回的当前授权用户信息。
- 上游工具：`linkedin_who_am_i`，无参数。
- 中间转换：只校验地址为 `user=me` 并透传上游结果。该信息可能包含免费试用状态等账号状态字段，但不用于绕过上游付费限制。

## 网关绑定与部署

- 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入扩展包；`gateway.yaml` 是完整片段，合并到网关配置中。
- 四个原生工具各自绑定一个 `search.sources` 实例，均设置 `adapter_only: true`，并全部列入 `extensions.linkmcp-hosted-linkedin-868b1d60.mcp_sources`。
- 远端 MCP 传输使用 Streamable HTTP，地址为 `https://app.linkmcp.io/api/mcp?ref=mcp-registry`，超时 30 秒。
- 网关运行环境需要设置 `LINKMCP_PAT`，值为用户在 LinkMCP 网页应用 **API Keys** 中创建的 Personal Access Token。网关以 `x-linkmcp-pat` 请求头传递该令牌。仓库的 `smithery.yaml` 已给出该请求头映射；仓库 README 同时说明可用 `Authorization: Bearer <access key>`。本适配器采用无需拼接前缀的 `x-linkmcp-pat` 方式。
- 本网关配置只适配访问令牌方式，不实现浏览器 OAuth 流程。只能使用 OAuth 且无法注入个人访问令牌的部署环境不能直接使用本片段。
- 不要将实际令牌写入 `gateway.yaml`、`asg-extension.json`、README 或源码；只通过运行环境变量提供。

## 凭据与套餐条件

- LinkMCP 是托管服务，所有能力都要求有效的 LinkMCP 账号访问令牌；不存在无凭据可读取的公开示例。
- 人物搜索 `linkedin_search_people` 需要付费 LinkMCP 套餐，并在 LinkMCP 中连接用户自己的 LinkedIn 账号。免费试用或未连接 LinkedIn 时，搜索应失败并返回上游说明，适配器的搜索运行时会返回 `{ ok: false, error: { kind: "api", message } }`。
- 按上游 README，个人资料和公司资料查询在免费试用中可用；用户信息查询用于识别当前授权账号。以上仍需要 LinkMCP 访问令牌。
- 示例地址中的 `https://www.linkedin.com/in/williamhgates` 与 `linkedin.com/company/stripe` 是格式示例；实际可读性取决于上游账号、套餐及目标对象是否存在。`user=me` 取决于当前令牌对应的账号。

## 错误与边界

- 对象地址格式错误抛出 `OBJECT_INVALID_REF`。
- 公司标识返回多个候选时抛出 `OBJECT_AMBIGUOUS`，不取首项。
- 上游错误文本包含未找到类信息时归类为 `OBJECT_NOT_FOUND`；包含认证、令牌、已连接 LinkedIn、付费或试用类信息时归类为 `OBJECT_AUTH_REQUIRED`；其他上游失败归类为 `UPSTREAM_ERROR`。
- 上游错误通过 `isError` 标志或异常抛出时均转为适配器错误；搜索运行时不抛出到网关，而是返回失败结果。
- 适配器不提供 `post`、邮箱或职位对象：当前证据中没有可按稳定地址直接冷启动读取帖子正文的工具；`find_email` 是基于姓名和公司输入的邮箱查找操作，返回结果也没有稳定的对象地址；本次只实现能够由已知引用直接读取并透传的对象。
- 搜索只读取上游返回的一页候选，不自动翻页；需要更多候选时应细化查询或由上游结果另行处理。

## 未实测说明

本次交付未使用任何真实 LinkMCP 凭据进行在线调用，因此搜索、个人资料、公司和当前用户读取均未实测。工具名、参数名及适用套餐依据仓库 README、`smithery.yaml` 和技能文档整理；仓库未提供完整的 MCP 工具 JSON Schema 和响应样例。实现按文档已知字段解析搜索候选，并对对象读取结果原样透传。若上游实际响应字段或错误文本变化，需要在持有凭据的环境中验证并调整字段提取和错误分类。
