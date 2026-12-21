# actionaly-3613d1d3

Actionaly 学校沟通只读适配器。适配器身份为 `actionaly-3613d1d3`，上游平台身份为 Actionaly，托管 MCP 端点为 `https://mcp.actionaly.com/v1`（Streamable HTTP）。

本适配器只提供只读业务能力，不执行提交表单、发送消息、确认通知、修改资料或生成个人登录链接等写操作。

## 业务输入

调用方只需提供可解析的业务 ref，无需预先获取内部 ID：

| 对象 | ref 形式 | 读取上游工具 |
| --- | --- | --- |
| `contact` | `actionaly-3613d1d3@contact=page[&cursor=<游标>]` | `app_user_list_contacts` |
| `form` | `actionaly-3613d1d3@form=pending[&cursor=<游标>]` | `app_user_list_pending_activities` |
| `notification` | `actionaly-3613d1d3@notification=page[&cursor=<游标>]` | `app_user_list_notifications` |
| `review` | `actionaly-3613d1d3@review=history[&cursor=<游标>]` | `app_user_list_activity_history` |

- `cursor` 是可选业务分页参数，来自上一页返回的 `links.next.ref`。
- 每个 ref 都可以冷启动直接读取，不依赖先前搜索、工具列表或会话。
- 不提供搜索能力（`provides` 为空），因为节选未提供可验证的搜索参数或可按单个 ID 冷启动读取的候选地址。
- 不把上游每个工具逐一映射为业务能力，只暴露上述四类对象读取。

## 业务输出

`resolve` 返回：

```json
{
  "type": "form",
  "data": {
    "items": [],
    "count": 0,
    "next_cursor": "上游游标"
  },
  "links": {
    "next": {
      "ref": "actionaly-3613d1d3@form=pending&cursor=...",
      "text": "下一页"
    }
  }
}
```

- `data.items` 为上游返回的记录数组，记录字段保持上游原样，不伪造 ID 或补齐缺失字段。
- `data.count` 为本页记录数。
- 存在下一页时返回顶层 `links.next`，不在读取当前页时预取下一页或关联对象。
- 错误时抛出带 `code` 的异常：`OBJECT_INVALID_REF`、`OBJECT_AUTH_REQUIRED`、`OBJECT_UPSTREAM_ERROR`；上游错误不会伪装成正常对象。

## 上游工具与中间转换

1. 解析 ref：按类型校验 `page`/`pending`/`history` 固定段，读取可选 `cursor`。
2. `form` 调用 `app_user_list_pending_activities` 时固定传入证据中出现的参数：`page_size=50`、`scope=all`、`sort=dueDate_asc`、`summary=false`，以及字段列表 `title`、`type`、`status`、`dueDate`、`updatedDate`、`displayName`、`concernedEntityId`、`targetId`、`activityId`；有游标时附带 `cursor`。
3. `contact`、`notification`、`review` 分别调用 `app_user_list_contacts`、`app_user_list_notifications`、`app_user_list_activity_history`；节选没有给出这些工具的入参 Schema，因此仅在没有游标时传空对象，有游标时只传 `cursor`。
4. 解析响应：优先使用 `structuredContent`，否则解析 `content[].text` 中的 JSON。
5. 提取分页：兼容数组结果，以及对象中的 `items`、`records`、`results`、`rows`、`data` 数组字段；从 `next_cursor`、`nextCursor`、`next_page_cursor` 或 `cursor` 提取下一页游标并生成 `links.next`。
6. `review` 对象是适配器对“已完成活动历史”的业务命名，上游没有单独名为 review 的工具。

## 部署与凭据要求

- 将 `gateway.yaml` 片段合并到网关配置，扩展键严格为 `actionaly-3613d1d3`。
- 上游为需要 Actionaly 账号登录的私有数据服务，没有公开匿名示例。首次使用需要完成 Actionaly 的 MCP 授权/OAuth 登录。
- 当前网关片段通过 `Authorization: "env:ACTIONALY_MCP_TOKEN"` 注入访问令牌；部署时设置环境变量 `ACTIONALY_MCP_TOKEN`，不得把真实令牌写入仓库或配置文件。若网关的 MCP 客户端直接托管 OAuth 流程，则按网关的 OAuth 配置处理，不要伪造静态凭据。
- 所有上游工具均为只读注解工具；未接入任何写工具。

## 未实测情况

- 没有可用的 Actionaly 账号凭据，未对线上端点实际调用验证。
- 节选只提供了工具名称、只读说明和部分技能中的调用参数，没有完整输入/输出 Schema。`app_user_list_contacts`、`app_user_list_notifications`、`app_user_list_activity_history` 的参数名与响应结构未获 Schema 确认；`cursor` 请求参数名由响应字段 `next_cursor` 推断。若上游实际要求其他参数名或分页字段，需要按实测结果调整。
- 响应字段提取采用保守多键兼容，不能保证覆盖上游所有实际返回形状。
- 未验证 OAuth 令牌的获取方式、过期行为及网关对远程 Streamable HTTP 的鉴权透传方式。
- 未实现搜索、单个联系人/通知读取、活动正文读取及任何写操作。
