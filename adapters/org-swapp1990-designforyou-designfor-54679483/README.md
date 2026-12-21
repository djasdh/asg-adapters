# DesignForYou 模板目录适配器

适配器 ID：`org-swapp1990-designforyou-designfor-54679483`

本适配器只暴露可只读获取的业务对象：DesignForYou 模板目录中的模板。上游的 `comic`、`post`、`screenshot` 是付费生成工具产出的设计结果，不属于只读对象，因此没有把生成工具包装成读取能力。

## 业务输入

### 搜索

通过搜索能力 `gateway.search:designforyou` 提交查询词，例如：

- `coffee shop logo`
- `instagram sale post`
- `meditation app screenshot`
- `comic panel`

运行时会读取完整的 `browse_templates` 目录，在模板名称、说明、类别、标签及原始条目字段中匹配查询词，并返回候选。`options.recallLimit` 控制候选数量，默认 20，范围 1 到 50。

### 对象读取

模板对象地址格式：

`org-swapp1990-designforyou-designfor-54679483@template=<序号>`

其中 `<序号>` 是该模板在 `browse_templates` 全量目录中的 1 起始位置。示例：

- `org-swapp1990-designforyou-designfor-54679483@template=1`
- `org-swapp1990-designforyou-designfor-54679483@template=2`
- `org-swapp1990-designforyou-designfor-54679483@template=3`

读取是冷启动的：`resolve` 只根据地址和当前 `ctx` 重新请求目录，不依赖先前的搜索或会话状态。

## 业务输出

### 搜索输出

成功时返回：

```json
{
  "ok": true,
  "latencyMs": 12,
  "results": [
    {
      "ref": "org-swapp1990-designforyou-designfor-54679483@template=1",
      "text": "[类别] 模板名称 — 模板说明 (id: 上游模板标识)"
    }
  ]
}
```

每条 `text` 都被压成单行。搜索失败时返回 `ok: false` 和 `error: { kind: "api", message: "失败原因" }`。

### 模板对象输出

`resolve` 返回 `type: "template"`，`data` 包含：

- `ordinal`：目录中的 1 起始序号；
- `id`：上游返回的模板标识字段，取 `id`、`template_id`、`templateId`、`slug`、`key` 中第一个非空值，没有则为 `null`；
- `name`：模板名称；
- `description`：模板说明；
- `category`：模板类别；
- `tags`：字符串标签数组；
- `details`：上游目录条目的原始对象。

序号越界抛出 `OBJECT_NOT_FOUND`，地址格式错误抛出 `OBJECT_INVALID_REF`，上游返回授权错误时抛出 `OBJECT_AUTH_REQUIRED`，其他上游解析或调用错误抛出 `OBJECT_UPSTREAM_ERROR`。

## 上游工具

只绑定一个上游工具：

- `browse_templates`：README 说明为免费的“浏览 119 个模板目录，可按类别筛选”工具。

未绑定 `recommend_template`、`get_text_fields`、`get_credits`，因为当前证据没有给出它们的参数和返回结构，也没有把它们定义为本任务的模板读取能力。未绑定 `generate`、`generate_variations`、`edit_text`、`vn_generate_sprite_sheet`，因为这些是会扣减额度的写入/生成动作，不符合只读要求，也不能当作 `comic`、`post`、`screenshot` 的读取接口。

## 必要的中间转换

1. 搜索和模板读取都调用 `browse_templates`，当前实现不传筛选参数，以获取全量目录。
2. 上游返回优先读取 MCP `structuredContent`；没有时解析第一个可解析为 JSON 的文本块。
3. 在返回对象中查找模板数组：优先检查 `templates`、`items`、`results`、`data`、`catalog`，再做有限深度的对象遍历；跳过 `categories`、`tags`、`fields` 等明显不是模板列表的键。
4. 模板数组中的每个元素按其在数组中的位置编号，从 1 开始。该编号同时用于生成 `template=<序号>` 地址和搜索结果的 `ref`，不需要调用者先获取上游内部 ID。
5. 模板字段名做兼容提取：名称取 `name`、`title`、`label`、`slug`、`id`；说明取 `description`、`summary`、`use_case`、`useCase`；类别取 `category`、`category_name`、`type`；标签取 `tags`、`keywords`；标识取 `id`、`template_id`、`templateId`、`slug`、`key`。
6. 搜索只做关键词匹配和排序，不生成图片，不调用付费工具，也不跨模板组合、筛选或导出；需要进一步比较时由 Agent 读取候选对象后在 Python 中决定。

## 部署

将四个文件放入扩展包目录，并确保 `gateway.yaml` 合并到网关配置中。`gateway.yaml` 使用远端 Streamable HTTP 传输，URL 必须保留结尾斜杠：

`https://designforyou.swapp1990.org/mcp/v2/`

`index.mjs` 为单文件 ESM，无第三方依赖，不需要构建步骤。

## 凭据要求

上游说明提供两种认证方式：

1. OAuth 浏览器登录，由 MCP 客户端保存令牌；
2. 在官网 `/connect` 生成长期令牌，通过 `Authorization: Bearer <token>` 发送。

当前网关绑定只支持静态请求头，因此使用第二种方式。部署时设置环境变量 `DESIGNFORYOU_MCP_TOKEN`，值为从官网生成的有效令牌。`gateway.yaml` 中只使用 `env:DESIGNFORYOU_MCP_TOKEN` 占位，不包含实际凭据。上游 connect 文档显示未认证的传输请求预期返回 401，因此没有把匿名访问当作可用路径。

## 未实测情况与限制

- 本次没有联网实测 `browse_templates`，也没有实际持有或验证 `DESIGNFORYOU_MCP_TOKEN`。
- 材料只给出了工具名称和一句说明，没有给出 `browse_templates` 的完整输入 Schema 与真实返回样例。当前实现依据“浏览目录、可按类别筛选”的说明，使用无参数调用，并对返回结构做了有限兼容解析；这两点需要在真实网关中验证。
- `template=<序号>` 是本适配器自定义的目录位置地址，不是上游模板 ID。目录顺序或条目数量发生变化时，同一序号可能指向不同模板；如果需要稳定标识，应使用 `data.id` 并通过重新搜索定位。
- 示例 `template=1`、`template=2`、`template=3` 依赖上游目录至少存在前三个条目；README 声称有 119 个模板，但该数量和实际条目内容未在本次实测中核对。
- 付费生成结果未纳入对象模型，因为它们不是只读资源；如后续需要生成或读取生成结果，应另行设计写入类能力并明确额度与授权条件。
