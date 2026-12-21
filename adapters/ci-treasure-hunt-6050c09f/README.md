# CI Treasure Hunt 适配器

- 适配器 ID：`ci-treasure-hunt-6050c09f`
- 上游：CI Treasure Hunt（Contact Improvisation 全球活动、场地、教师与社区目录）
- 上游地址：`https://citreasurehunt.com/api/mcp`（Streamable HTTP）
- 仓库：`https://github.com/ci-treasure-hunt/ci-treasure-web`，固定提交 `062fd74b8aad59dbe4326d7c1d3dcee2d3799198`

## 提供对象

- `ci-treasure-hunt-6050c09f@event=<id>`：活动
- `ci-treasure-hunt-6050c09f@venue=<id>`：场地
- `ci-treasure-hunt-6050c09f@contact=<id>`：教师、组织者或联系人

解析器从地址中取出 ID，调用上游对应的只读详情工具，将响应解包为对象数据。数字 ID 以数字传递，其余 ID 保留字符串。上游明确返回不存在时映射为 `OBJECT_NOT_FOUND`，返回鉴权错误时映射为 `OBJECT_AUTH_REQUIRED`，其他上游错误直接抛出。

## 部署

将 `gateway.yaml` 合入 ASG 网关，启用扩展 `ci-treasure-hunt-6050c09f`，并部署 `index.mjs` 与 `asg-extension.json`。网关通过远端 MCP 传输直接访问上游，无需本地进程或 npm 包。

## 凭据要求

上游公开目录的读取预期无需凭据，因此 `gateway.yaml` 未配置认证头。若上游对详情读取要求登录，可在传输配置中增加 `headers.Authorization: "env:变量名"`，并通过环境变量注入，禁止写入实际令牌。向目录添加或管理活动需要登录，本适配器只读，不调用任何写工具。

## 未实测与限制

- 当前材料只有服务器注册信息与仓库节选，没有上游 `tools/list`、工具输入输出 Schema 或实际响应样例。`get_event`、`get_venue`、`get_contact` 三个工具名、参数 `{ id }` 及对象示例 ID 均未经实测，需在接入前用上游工具清单核对并按实际 Schema 调整映射；若上游工具名不同，只需修改 `gateway.yaml` 与 `index.mjs` 中的源名映射。
- 未验证公开读取是否真的无需凭据，也未验证返回对象中 ID 的字段名和数据类型。
- 未实现搜索能力：材料未提供搜索工具名、查询参数或分页结构，无法可靠生成可定位引用。
- 当前未从对象字段生成 `links`，以避免在未确认关联字段可解析的情况下制造无效引用。
- 上游可能返回 `structuredContent`、JSON 文本或按对象类型包裹的字段；解析器兼容常见包裹形式，但需以真实响应复核。
