# Valkiria Social Media 适配器

- adapterId：`valkiria-social-media-a72abd86`
- 上游：Valkiria Social Media 远程 MCP，`https://valkiria.pro/mcp/social-media`，Streamable HTTP。
- 本适配器只读，不调用发布、审批或任何写工具。

## 业务输入与输出

### `post`

- 输入地址：`valkiria-social-media-a72abd86@post=<序号>`，序号从 1 开始，对应 `smm_posts_list` 当前返回列表中的位置。
- 输出：`{ type: "post", data: <上游单条帖子记录> }`。
- 序号越界返回 `OBJECT_NOT_FOUND`；地址格式错误返回 `OBJECT_INVALID_REF`。

### `collection`

- 输入地址：`valkiria-social-media-a72abd86@collection=posts`，或带页码的 `collection=posts;page=<页码>`。
- 输出：`{ type: "collection", data: { items, page, pageSize, total }, links }`。
- `items` 每项为 `{ ref, text }`，`ref` 指向对应序号的 `post`；`text` 取帖子中可读的标题、正文、名称或 ID 等字段。
- 每页 50 条，由适配器对上游单次列表结果做本地切页，因此可以只读一页，不会为翻页额外请求上游。存在前一页或后一页时提供 `links.prev` / `links.next`。

## 上游工具与中间转换

| 业务能力 | 上游工具 | 调用参数 | 转换 |
| --- | --- | --- | --- |
| 读取帖子列表、单条帖子 | `smm_posts_list` | `{}` | 解析 MCP `structuredContent` 或文本 JSON，从 `posts`、`items`、`results`、`rows`、`data` 等列表字段中提取记录；按 1 起始序号定位单条帖子或切分集合页。 |

本适配器不实现搜索：材料只给出了列表工具，没有可验证的查询参数或搜索工具，因此未声明搜索能力。`smm_accounts_list`、`smm_posts_performance`、`smm_publish` 不是本次提供的读取能力所需，未绑定。`store`、`product`、`workspace` 在材料中没有可查证的读取工具、参数或响应结构，未声明相应对象，避免用空壳或猜测接口冒充数据。

## 部署

将 `index.mjs` 与 `asg-extension.json` 作为扩展包部署，并把 `gateway.yaml` 片段合并到网关配置中。`gateway.yaml` 为上游工具 `smm_posts_list` 单独建立私有实例 `valkiria_social_media_smm_posts_list`，由扩展键 `valkiria-social-media-a72abd86` 引用。

## 凭据要求

上游需要 Valkiria 账号授权。网关使用静态 HTTP 头，因此采用文档给出的开发者 API Key 作为 Bearer 凭据：

1. 在部署环境中设置 `VALKIRIA_AUTHORIZATION`，其值为完整的授权头内容，例如 `Bearer vk_live_...`。
2. 不要把真实凭据写入 `gateway.yaml`、扩展包或版本库。

若只能使用 OAuth 2.1 PKCE 而不使用 API Key，需要由网关提供 OAuth 客户端和令牌注入能力；当前静态头配置本身不完成交互式 OAuth 登录。上游账号还需已连接至少一个可用社交账号，否则列表可能为空或返回上游权限错误。

## 未实测情况

材料没有给出 `smm_posts_list` 的请求参数 Schema、返回字段 Schema、是否需要账号参数或分页游标，也没有提供可用的测试凭据。因此以下内容未经真实调用验证：

- `{}` 是否能被上游接受并返回当前账号的帖子列表；
- 列表字段是否落在已兼容的 `posts`、`items`、`results`、`rows`、`data` 结构中；
- 单条帖子字段的具体名称和数据类型；
- 无 API Key 时 OAuth 授权流程与网关的集成方式。

这些情况下适配器只做通用 JSON 提取与结构校验；上游报错会原样转成错误，不会伪造帖子数据。
