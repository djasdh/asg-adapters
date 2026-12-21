# github-trending-repos-releases-monit-ce078b06

本扩展包只提供 GitHub Release 的只读业务能力，不暴露 Trending 榜单、Topic 或仓库搜索；当前材料不足以确认这些能力的上游输出结构，因此未实现对应对象或搜索能力。

## 业务输入

扩展包地址统一以 `github-trending-repos-releases-monit-ce078b06@` 开头，支持以下两类地址：

- `release=<owner>/<repo>@<tag>`：读取指定仓库的指定 Release。`<tag>` 为 `latest` 时表示读取该仓库最新的 Release；其他值按 Release 的 `tagName` 精确匹配。
- `releases=<owner>/<repo>`：读取指定仓库近期 Release 的一页集合。集合条目的 `ref` 可直接用于读取对应的 `release` 对象。

示例：

- `github-trending-repos-releases-monit-ce078b06@release=vercel/next.js@latest`
- `github-trending-repos-releases-monit-ce078b06@releases=vercel/next.js`

`owner/repo` 必须是 `owner/name` 形式的 GitHub 仓库全名。`latest` 是保留的定位值，不要求仓库存在同名标签。指定具体标签时，适配器只在上游返回的最近 20 条 Release 中查找；更早的历史 Release 不在当前实现范围内。

## 业务输出

### `release` 对象

`resolve` 返回：

```json
{
  "type": "release",
  "data": {
    "type": "release",
    "fullName": "owner/repo",
    "tagName": "v1.2.3",
    "releaseTitle": "Release title",
    "releaseNotes": "Release notes",
    "releaseUrl": "https://github.com/owner/repo/releases/tag/v1.2.3",
    "ref": "release=owner/repo@v1.2.3"
  }
}
```

上游返回的其他字段会原样保留在 `data` 中。`releaseNotes` 不保证是纯文本，可能是上游给出的 HTML 或 Markdown 内容。对象不预取其他 Release，也不生成仓库、Trending 或日志等未实现对象的链接。

### `releases` 集合对象

`resolve` 返回：

```json
{
  "type": "releases",
  "data": {
    "repository": "owner/repo",
    "count": 2,
    "items": [
      {
        "ref": "release=owner/repo@v1.2.3",
        "text": "owner/repo · v1.2.3 · Release title · Release notes 摘要"
      }
    ]
  }
}
```

`data.items` 是引用记录数组，每一项的 `ref` 都能被本扩展包重新解析。集合没有上游分页游标，因此不提供 `links.next` 或 `links.prev`；当前最多返回上游给出的最近 20 条 Release。空集合表示上游成功返回但没有匹配的 Release 行，不视为错误。

### 错误

- `OBJECT_INVALID_REF`：地址格式不符合上述两类地址。
- `OBJECT_NOT_FOUND`：指定仓库或指定标签的 Release 未在本次上游返回中找到。
- `OBJECT_AUTH_REQUIRED`：上游错误文本表明缺少、无效或无权使用 Apify 授权。
- `OBJECT_UPSTREAM_ERROR`：上游工具报错，或返回内容不是可识别的 Release 数据。

## 上游工具与中间转换

- 上游 MCP 端点：`https://mcp.apify.com/?tools=kesar_chen/github-trending-releases-monitor`。
- 网关绑定的原生工具名：`kesar_chen--github-trending-releases-monitor`。
- 适配器只通过 `ctx.mcp.call` 调用该工具，不调用其他工具，不依赖之前的搜索、工具列表或会话状态。
- 每次 `resolve` 都直接按仓库全名冷启动读取。调用参数固定包含：
  - `repos: [repo]`
  - `includeTrending: false`
  - `includeReleases: true`
  - `maxReleasesPerRepo: 1`（`latest`）或 `20`（具体标签、集合页）
  - `excludePrereleases: false`
  - `onlyNew: false`
- 适配器从 MCP 结果中优先读取 `structuredContent`，否则解析文本内容中的 JSON；随后只保留 `type === "release"`、`tagName` 非空且 `fullName` 与请求仓库大小写不敏感匹配的行。
- 对 `release` 地址，`latest` 取上游排序后的第一条匹配行；具体标签按 `tagName` 精确过滤，找不到即失败，不把近似标签当作目标。
- 对 `releases` 地址，将匹配行转换为 `release=<owner>/<repo>@<tagName>` 引用记录，并附带单行摘要文本。
- 未实现搜索能力，因此 manifest 的 `provides` 为空，`index.mjs` 不导出搜索运行时。

## 部署

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml` 放入同一扩展包目录。
2. 在网关配置中合并 `gateway.yaml` 的 `search.sources` 与 `extensions` 片段。源键名为 `github_trending_releases_actor`，扩展键名必须保持为 `github-trending-repos-releases-monit-ce078b06`。
3. 为网关进程设置环境变量 `APIFY_AUTHORIZATION`，其值必须是完整的 HTTP Authorization 值：`Bearer <APIFY_TOKEN>`。`APIFY_TOKEN` 从 Apify 控制台的 API 与集成页面获取。不要把真实 token 写入仓库、README 或 YAML。
4. 确认运行网关的进程能够访问 `mcp.apify.com`，并且上游账号有可用额度；该工具会在 Apify 账号中实际运行 Actor，可能产生费用。
5. 重新加载网关后，用 manifest 中的两个示例地址验证 `release` 与 `releases` 对象能否直接读取。

## 凭据要求

必须提供 Apify API Token，并以 `Bearer` 形式放入 `Authorization` 请求头。没有凭据时，上游会返回鉴权错误，适配器将其映射为 `OBJECT_AUTH_REQUIRED`。本包不包含任何实际凭据，也不提供无凭据的成功示例。

## 未实测情况

- 未使用真实 Apify 账号和 token 实测该远程 MCP 端点，因此未验证实际账号额度、网络可达性和 Actor 运行耗时。
- 材料中的 Registry 清单只给出了远程 MCP URL 与授权要求，没有给出 `tools/list` 结果。原生工具名按 Apify MCP 对 Actor 工具常用的 `owner--actor-name` 规则绑定为 `kesar_chen--github-trending-releases-monitor`；如果该端点实际暴露的名称不同，需要以真实 `tools/list` 为准调整 `gateway.yaml` 的 `tool` 字段和 `index.mjs` 中的 `TOOL` 常量。
- 材料只通过 n8n 模板确认了 `repos`、`includeTrending`、`includeReleases`、`maxReleasesPerRepo`、`excludePrereleases`、`onlyNew` 等输入字段，以及 `release` 行的 `type`、`fullName`、`tagName`、`releaseNotes`、`releaseTitle`、`releaseUrl` 字段；未实测 `maxReleasesPerRepo: 20` 是否被上游输入 Schema 接受，也未实测 MCP 返回是否总是包含 `structuredContent`。
- 示例仓库 `vercel/next.js` 来自材料中的 n8n 模板，但未在本次交付环境中实际调用上游确认其最新 Release 内容。
- 未验证上游对不存在仓库、无 Release 仓库、私有仓库和速率限制的具体错误文本；适配器只能按通用错误与鉴权关键词进行分类。
