# CarbonMeld 适配器（carbonmeld-8d6c086f）

## 范围与对象

本适配器只读访问 CarbonMeld 远程 MCP 服务，向上层提供两类业务能力：

1. **项目搜索**：一次搜索返回项目候选及其可解析引用。
2. **项目读取**：按 `project` 引用读取一个 CarbonMeld 项目记录。

当前只声明 `project` 对象，不声明 `carbon` 对象。原因：所给证据只列出 `search_projects`、`get_project` 等工具名称与说明，没有提供可单独按标识读取“碳资产/碳信用”对象的工具、入参或返回 Schema。为避免伪造对象、标识和字段，未将 `carbon` 包装成空壳或重复的项目记录。

本适配器不迁移上游的其他工具。报价核验、排名、方法论、开发商、买方、组合、报告下载、统计等能力均未在本包中声明，因为它们不属于本节选可确认的“搜索候选、读取对象或一页集合”范围，且缺少必要的入参与返回定义。

## 业务输入与输出

### 搜索：`gateway.search:carbonmeld-8d6c086f`

**业务输入**

| 输入 | 说明 |
|---|---|
| `query` | 必填搜索词，对应上游按词语、标准、国家、方法论、行业、开发商、最低评分或声明检索项目的能力。 |
| `options.recallLimit` | 可选，返回候选数量上限；未提供时最多返回 20 条。 |
| `options.signal` | 可选取消信号；调用前检查是否已取消。 |

**业务输出**

成功时返回：

```json
{
  "ok": true,
  "latencyMs": 1,
  "results": [
    {
      "ref": "carbonmeld-8d6c086f@project=<编码后的项目标识>",
      "text": "单行候选说明"
    }
  ]
}
```

失败时返回：

```json
{
  "ok": false,
  "latencyMs": 1,
  "error": {
    "kind": "api",
    "message": "失败原因"
  }
}
```

搜索只返回候选引用与单行摘要，不预取项目详情。

### 项目读取：`project`

**业务输入**

- 地址：`carbonmeld-8d6c086f@project=<项目标识>`。
- `<项目标识>` 为上游项目标识，可包含数字或字符串；适配器在地址中使用 URL 编码，解析时解码。
- 纯数字标识会转换为数字后传给上游，其余保留字符串。

**业务输出**

```json
{
  "type": "project",
  "data": {
    "…": "上游 get_project 返回的项目记录"
  }
}
```

适配器不伪造字段，不重命名上游项目字段，也不在读取项目时附加方法论、开发商、买方等关联对象的预取结果。当前证据没有给出可验证的关联对象读取方式，因此未生成 `links`。

**错误**

- `OBJECT_INVALID_REF`：地址不符合 `project=<标识>` 或标识编码无效。
- `OBJECT_AUTH_REQUIRED`：上游错误信息表明未认证、令牌无效、需要登录或返回 401/403。
- `OBJECT_NOT_FOUND`：上游错误信息表明项目不存在。
- 其他上游错误或返回格式错误直接抛出普通错误。

## 上游工具与中间转换

| 适配器能力 | 上游工具 | 转换 |
|---|---|---|
| 搜索 | `search_projects` | 以 `{ "query": "<搜索词>" }` 调用；从 `structuredContent` 或 `content[0].text` 的 JSON 中解析响应；从数组响应或 `projects`、`results`、`items`、`data` 字段中取候选行；从 `id`、`project_id`、`projectId`、`slug`、`key` 中依次取项目标识；生成 `carbonmeld-8d6c086f@project=<标识>` 引用和单行摘要。 |
| 项目读取 | `get_project` | 从引用中解码项目标识；纯数字转为数字；以 `{ "id": "<标识>" }` 或 `{ "id": <数字> }` 调用；若返回 `{ "project": { ... } }` 则解包 `project`，否则保留原对象；校验结果为对象。 |

上游工具名在 `gateway.yaml` 中分别绑定为私有 MCP 源 `carbonmeld_search_projects` 和 `carbonmeld_get_project`，均为 `adapter_only: true`。每个原生工具单独绑定，未将多个工具混入同一实例。

## 地址与示例

引用格式：

```text
carbonmeld-8d6c086f@project=<项目标识>
```

`asg-extension.json` 中的示例为 `carbonmeld-8d6c086f@project=kariba-redd`，仅用于展示地址形状。由于本节选没有给出真实项目 ID，且未提供可用的 CarbonMeld 凭据进行在线核验，该示例不能保证在上游直接命中。部署后应先执行一次搜索，再用返回的真实 `ref` 替换示例；不应把未经核验的示例当作已存在项目。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 和本说明放入同一扩展包目录。
2. 在网关中加载扩展，确保 `gateway.yaml` 的 `extensions` 键严格为 `carbonmeld-8d6c086f`，并包含两个已声明的 `mcp_sources`。
3. 配置环境变量 `CARBONMELD_AUTHORIZATION`，值应为上游要求的完整 `Authorization` 头内容，例如 `Bearer <访问令牌>`。
4. 重启或重载网关，使搜索源与扩展生效。

`gateway.yaml` 使用远端 Streamable HTTP 地址 `https://carbonmeld.com/api/v1/mcp`，不包含任何实际凭据。

## 凭据要求

CarbonMeld 官方说明要求使用 CarbonMeld 账户完成 OAuth 2.1 授权，并说明存在 API-key 连接方式。本包不实现交互式 OAuth 流程；网关通过静态 `Authorization` 请求头访问上游，因此部署环境必须提供可由该请求头携带的有效访问令牌或 API key。令牌失效后需要重新授权或更新环境变量。

本包没有提供匿名可用的实际示例。没有凭据时，上游调用会失败，读取接口会按错误信息映射为 `OBJECT_AUTH_REQUIRED` 或普通上游错误。

## 未实测情况与部署前核对

以下内容未在真实 CarbonMeld 服务上实测：

- 未持有可用的 CarbonMeld OAuth 或 API key，因此搜索和读取均未在线验证。
- 节选只提供工具名称、用途说明和服务器信息，没有提供 `search_projects` 与 `get_project` 的完整输入 Schema。代码目前按 `search_projects` 的 `query` 参数、`get_project` 的 `id` 参数实现；部署前必须用真实工具 Schema 或一次真实调用核对参数名，若不匹配需要调整。
- 搜索响应的数组位置与项目标识字段按常见结构做了兼容解析；真实响应字段需核对。若上游要求分页参数，当前实现未推断或伪造分页参数。
- `get_project` 是否接受 URL 编码前的 slug、内部数字 ID，或两者都接受，尚未确认。示例中的 `kariba-redd` 不是已核验标识。
- 未声明 `carbon` 对象；如后续获得该对象的真实读取工具、入参、返回 Schema 与可用标识，可再增加对象声明及对应读取路径。
- 关联对象链接未生成，原因是没有可验证的上游引用格式；后续只有在确认关联对象可独立冷启动读取后才能增加 `links`。
