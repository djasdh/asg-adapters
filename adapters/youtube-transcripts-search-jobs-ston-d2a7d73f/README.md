# YouTube 字幕、频道与评论检索（Stonebridge）

## 上游与部署地址

- 上游 MCP：`https://mcp.apify.com?tools=stonebridgeapi/youtube-transcript-api,stonebridgeapi/youtube-search-scraper,stonebridgeapi/youtube-comments-scraper,stonebridgeapi/youtube-video-details-scraper,stonebridgeapi/youtube-channel-scraper,stonebridgeapi/youtube-channel-transcripts`
- 上游发布者：`stonebridgeapi`，仓库 `stonebridgeapi/stonebridgeapi`
- 对应 npm 包信息：`stonebridgeapi@0.6.0`，本次直接使用仓库登记的 Apify 远端 MCP，不安装 npm 包。
- 传输方式：Streamable HTTP。
- 网关配置位于 `gateway.yaml`，将四个原生 Actor 工具分别绑定为 `yt_transcript`、`yt_search`、`yt_channels`、`yt_comments`。

## 凭据要求

所有已实现能力都需要 Apify API Token，没有无凭据可成功读取的示例。

1. 在 Apify 控制台创建 Token。
2. 在部署环境中设置 `APIFY_AUTH_HEADER`，值为 `Bearer <APIFY_TOKEN>`。
3. `gateway.yaml` 中只引用 `env:APIFY_AUTH_HEADER`，不保存真实凭据。

Apify 按抓取结果计费，搜索、字幕、评论、频道均可能产生费用；失败查询通常不计费，但应以 Apify 实际账单为准。

## 对象地址

适配器前缀固定为 `youtube-transcripts-search-jobs-ston-d2a7d73f`。

### transcript

格式：

```text
youtube-transcripts-search-jobs-ston-d2a7d73f@transcript=<11位YouTube视频ID>
```

示例：

```text
youtube-transcripts-search-jobs-ston-d2a7d73f@transcript=dQw4w9WgXcQ
```

直接按视频 ID 冷启动抓取字幕，返回字幕正文、视频地址、标题、语言、自动生成标记、分段、章节等可用字段。若上游输出带频道 handle，会附带指向频道对象的 `links.channel`。没有字幕或视频不可用时抛出 `OBJECT_NOT_FOUND`。

### channel

格式：

```text
youtube-transcripts-search-jobs-ston-d2a7d73f@channel=<@handle 或 UC频道ID>
```

示例：

```text
youtube-transcripts-search-jobs-ston-d2a7d73f@channel=@mkbhd
youtube-transcripts-search-jobs-ston-d2a7d73f@channel=@freecodecamp
```

按 handle 或频道 ID 冷启动抓取频道资料，返回上游频道字段并补充 `url`。字段通常包括订阅者、总观看量、视频数、加入日期、国家、简介链接和商务邮箱可用性等，具体名称以上游实际响应为准。

### comment

格式：

```text
youtube-transcripts-search-jobs-ston-d2a7d73f@comment=<11位视频ID>/<1-200的评论序号>
```

示例：

```text
youtube-transcripts-search-jobs-ston-d2a7d73f@comment=dQw4w9WgXcQ/1
```

这里使用“视频 ID + 评论抓取器默认排序下的第 N 条”作为可冷启动地址，而不是声称使用 YouTube 评论 ID。原因是现有材料没有提供按评论 ID 直接查询的上游工具，也没有可引用的真实评论 ID 示例；直接编造评论 ID 会生成不可解析的引用。序号会随评论排序和新评论变化，不适合作为长期稳定主键。评论对象附带指向该视频字幕的 `links.transcript`。

### company（未实现）

任务标签中包含 `company`，上游描述也提到公司招聘网站职位，但登记的可调用远端地址只选择了六个 YouTube Actor，未包含职位/公司 Actor；节选材料也没有给出任何公司或职位工具的名称、输入参数和真实对象示例。因此没有提供 `company` 对象，也没有伪造职位或公司 ID。

## 搜索能力

搜索入口 ID：`gateway.search:youtube-transcripts-search-jobs-ston-d2a7d73f`。

输入关键词后调用 YouTube 搜索 Actor，返回一行式结果，每条的 `ref` 指向可读取字幕的 `transcript` 对象。结果数量受 `options.recallLimit` 限制，上限 50。空结果返回 `ok: true`；上游失败或鉴权失败返回 `ok: false` 和 `error.kind: "api"`。

## 实现说明

- 仅通过 `ctx.mcp.call` 访问上游，未调用任何写操作。
- 对外只暴露 `transcript`、`channel`、`comment` 三种对象和一个搜索入口。
- 评论解析会抓取到目标序号为止的顶层评论；该操作按结果计费，应避免大序号频繁冷启动。
- 字幕、评论、频道和搜索的原始字段名按上游响应保留或归一化；解析失败、无结果、鉴权失败会分别抛出带错误码的异常。

## 部署方式

将 `gateway.yaml` 片段合并到网关配置，把扩展文件放入扩展目录，并在启动网关前设置：

```bash
export APIFY_AUTH_HEADER='Bearer <APIFY_TOKEN>'
```

随后由网关按适配器 ID 加载 `index.mjs`，无需额外依赖或构建步骤。

## 未实测情况

本文件交付前没有在真实网关中联网调用 Apify，也没有验证实际账号的配额、计费和返回字段。以下内容依赖材料推断，部署后应先用 `tools/list` 和一次真实调用核对：

- 远端动态工具名按 Apify 约定写为 `stonebridgeapi--<Actor名>`。
- Actor 输入使用 `videos`、`searchQueries`、`channels` 等字段；字段名或行为若与线上 Schema 不一致，需要按实际 `tools/list` 调整 `index.mjs` 中的调用参数。
- 搜索和频道结果的具体字段名可能存在差异，解析器已对常见别名做了兼容，但仍应以真实响应为准。
