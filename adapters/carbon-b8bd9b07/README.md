# Carbon 单源适配器（carbon-b8bd9b07）

## 上游与地址

- 上游：Carbon / carbon.talent，仓库 `CarbonDataSolutions/carbon-mcp`，版本 `1.0.5`。
- MCP 地址：`https://mcp.carbondatasolutions.com/mcp`，传输方式为 Streamable HTTP。
- 首页：`https://www.carbondatasolutions.com/mcp`。

## 适配对象

- `carbon-b8bd9b07@carbon=<profileId>`：调用上游只读工具 `get_talent_profile`，返回脱敏人才档案。人才 ID 通常来自 `search_talent` 的搜索结果。
- `carbon-b8bd9b07@post=<roleId>`：调用上游只读工具 `get_role`，返回当前 Carbon 公司账号下的一个职位。职位属于登录账号所在公司，不能跨公司读取。

对象 ID 会进行 URL 解码和路径字符校验，再交给上游工具。上游返回 `profile` / `role` 包装对象时取出内部对象；未找到对象时返回 `OBJECT_NOT_FOUND`，上游调用失败时返回 `OBJECT_UPSTREAM_ERROR`。本适配器不声明 `links`，因为现有资料没有给出可在多个已声明对象之间稳定解析的关联 ID 路径。

## 搜索

提供搜索能力 `gateway.search:carbon-b8bd9b07`，底层只读调用 `search_talent`，参数为 `{ query, limit }`。搜索结果会解析结构化响应中的 `talents`、`profiles`、`results`、`items` 或 `data` 数组，仅把能找到 `id`、`talentId` 或 `profileId` 的记录转换为 `carbon-b8bd9b07@carbon=...` 引用；每条文本合并姓名、标题、地点、技能、经验年限和摘要等可用字段，并压成单行。不会生成缺少可用 ID 的引用。

## 凭据与部署

- 上游使用 OAuth 登录 carbon.talent 公司账号；文档说明公司数据按登录账号隔离，搜索、职位和人才档案都按同一授权上下文读取。
- 网关实例通过 `Authorization: env:CARBON_AUTHORIZATION` 注入凭据。部署前需要在环境中取得有效的 Carbon 访问令牌，值按 `Bearer <access_token>` 形式配置；不要把真实令牌写入仓库或 YAML。
- 本适配器不代替用户完成交互式 OAuth 登录或刷新令牌。令牌缺失、过期或未授权时，读取应失败并提示需要授权；实际错误映射取决于网关对上游 401/403 的包装方式。
- 三个只读原生工具分别绑定为独立实例：`carbon_b8bd9b07_get_talent_profile`、`carbon_b8bd9b07_get_role`、`carbon_b8bd9b07_search_talent`。没有绑定 `create_role_draft`、`post_role`、`move_applicant_stage` 等写工具。
- 将 `gateway.yaml` 片段合并到网关配置并加载 `asg-extension.json` 与 `index.mjs` 即可部署。示例 ID 是符合格式的占位值，不代表真实存在的档案或职位。

## 未实测与限制

- 当前节选没有提供 `tools/list` 的完整输入 Schema，也没有可用的 Carbon 公司令牌，因此未对真实上游进行调用测试。适配器依据文档描述使用 `{ id }` 读取人才档案和职位、使用 `{ query, limit }` 搜索人才；如果线上 Schema 的实际字段名不同，需要按 `tools/list` 结果调整调用参数。
- Carbon 的目录和职位均为公司授权数据，材料中没有无需凭据即可读取的公开接口，因此未提供无凭据成功示例。
- 搜索结果的数组层级和字段名按常见包装做了宽松解析，并以实际响应结构为准；若上游返回的其他数组早于结果数组出现，或响应形态超出上述包装，可能需要补充针对真实响应的解析。
- `resolve` 只做只读读取；上游工具返回的业务错误不会被包装成对象，搜索遇到错误时返回 `{ ok: false, ... }`。
