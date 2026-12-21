# youtube-transcript-kim

YouTube 字幕读取适配器。它把一个 YouTube 视频 ID 和字幕语言请求映射为上游 `get_transcript` 工具调用，返回一个 `transcript` 对象。适配器只做只读读取，不提供视频搜索、视频分析或字幕搜索。

## 业务对象与地址

- 对象类型：`transcript`
- 地址形式：`youtube-transcript-kim@transcript=<videoId>[?lang=<code>&timestamps=<1|0>&strip_ads=<1|0>]`
- 示例：
  - `youtube-transcript-kim@transcript=dQw4w9WgXcQ`
  - `youtube-transcript-kim@transcript=dQw4w9WgXcQ?lang=en&timestamps=1&strip_ads=0`

`<videoId>` 必须是 YouTube 视频 ID，即 10 至 11 位字母、数字、下划线或连字符，可带前导连字符。地址不接受完整视频 URL；调用者不需要先调用其他工具获取内部 ID。

## 业务输入

| 位置 | 名称 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| 地址路径 | `videoId` | 是 | 无 | YouTube 视频 ID |
| 查询参数 | `lang` | 否 | `en` | 期望字幕语言代码，例如 `en`、`ko`、`zh-Hans`、`pt-BR` |
| 查询参数 | `timestamps` | 否 | `false` | `1`/`true` 输出带时间戳的文本；`0`/`false` 输出连续文本 |
| 查询参数 | `strip_ads` | 否 | `true` | `1`/`true` 请求按章节标记过滤赞助片段；`0`/`false` 保留 |

`lang` 只是请求语言。上游找不到该语言时会自动回退到英语或该视频可用的第一种字幕语言，并在正文开头加入说明；调用者不能强制禁止回退。未知查询参数、非法布尔值、非法语言代码或非法视频 ID 都会以 `OBJECT_INVALID_REF` 拒绝。

## 业务输出

`resolve` 返回：

```js
{
  type: 'transcript',
  data: {
    videoId: 'dQw4w9WgXcQ',
    requestedLanguage: 'en',
    includeTimestamps: false,
    stripAds: true,
    text: '...',
    meta: '标题 | 作者 | 订阅数 | 观看数 | 发布日期',
    title: '...',
    author: '...',
    subscriberCount: '...',
    viewCount: '...',
    publishDate: '...'
  }
}
```

- `text`：优先取上游第一个非空文本内容块，即带换行的字幕正文；其中可能包含上游追加的语言回退提示、广告过滤提示或未找到章节标记的提示。
- `meta`：上游 `structuredContent.meta` 原始字符串。
- `title`、`author`、`subscriberCount`、`viewCount`、`publishDate`：把 `meta` 按 ` | ` 从右向左拆分得到；当 `meta` 不足五段时不提供这些字段，`meta` 仍原样保留。标题本身含 ` | ` 时会保留在 `title` 中；作者名含 ` | ` 时字段可能不准确。

对象不提供 `links`，因为上游没有返回关联对象。

## 上游工具与转换

上游包为 `@kimtaeyoon83/mcp-server-youtube-transcript`，版本 `0.1.2`。本适配器只绑定并调用以下只读工具：

| 上游工具 | 适配器调用参数 | 用途 |
| --- | --- | --- |
| `get_transcript` | `url`: 视频 ID；`lang`: 请求语言；`include_timestamps`: 是否带时间戳；`strip_ads`: 是否过滤广告片段 | 读取指定视频的字幕及元信息 |

必要的中间转换全部在 `index.mjs` 中完成：

1. 校验并拆分 ref，把 `timestamps`、`strip_ads` 的 `1/0/true/false` 转为布尔值，把 `lang` 传入上游。
2. 仅通过 `ctx.mcp.call('get_transcript', ...)` 只读调用上游，并把 `resolve` 运行时的 `signal` 作为调用选项传递。
3. 检查 `isError`。上游错误文本包含 `unavailable`、`no transcript`、`captions` 或 `not available` 时抛出 `OBJECT_NOT_FOUND`，其他上游错误抛出 `OBJECT_UPSTREAM_ERROR`。
4. 从 `structuredContent` 和文本内容块中提取正文与 `meta`，空正文或缺少结构化数据时抛出 `OBJECT_UPSTREAM_INVALID`。
5. 从 `meta` 右侧拆出发布日期、观看数、订阅数和作者，剩余部分作为标题。

上游工具 `analyze_video` 未绑定：它返回的是 TwelveLabs Pegasus 的视频理解结果，不是字幕对象，且需要 `TWELVELABS_API_KEY` 和公开直链媒体文件。

## 搜索能力

上游只有按已知视频读取字幕的工具，没有视频搜索工具。本适配器声明 `provides: []`，不导出 `engine`，也不在 manifest 中声明 `search_engines`。`gateway.yaml` 中的 `search.sources` 仅用于登记私有上游工具绑定，不表示提供搜索。

## 部署与网关

`gateway.yaml` 为原生工具 `get_transcript` 单独绑定一个实例 `youtube_transcript_kim_get_transcript`，并由扩展键 `youtube-transcript-kim` 引用。启动方式为：

```yaml
transport:
  type: stdio
  command: npx
  args:
    - "-y"
    - "@kimtaeyoon83/mcp-server-youtube-transcript@0.1.2"
```

适配器源码 `index.mjs` 为无依赖单文件 ESM，直接作为扩展入口加载。`timeout_ms: 150000` 为直接抓取和可能的上游 Apify 回退预留时间；实际耗时取决于上游网络。

## 凭据要求

- 读取字幕本身不需要任何 API Key 或登录凭据。
- `APIFY_TOKEN` 是可选的上游回退配置，默认网关片段未传递。如果部署网络访问 YouTube 经常遇到 HTTP 429 或空字幕，可在该 `mcp` 源上增加环境变量，例如 `APIFY_TOKEN: "env:APIFY_TOKEN"`；该变量会按上游逻辑产生 Apify 账户费用。不要将真实令牌写入仓库。
- `TWELVELABS_API_KEY` 仅用于未绑定的 `analyze_video`，本适配器不需要。

## 未实测情况与限制

- 本次交付未实际启动网关、未调用 npm 包、未读取示例视频字幕；示例中的 `dQw4w9WgXcQ` 是上游评测代码中使用的真实格式视频 ID，但是否在当前网络下可读取、是否包含指定语言字幕以及是否命中章节过滤均未实测。
- 上游直接抓取依赖 YouTube 页面和内部字幕接口，可能受网络出口、HTTP 429、地区限制、字幕关闭或接口变更影响；没有配置 `APIFY_TOKEN` 时上游不会自动回退。
- 上游自动语言回退意味着返回正文可能不是请求语言；目前不单独解析实际语言字段，调用者应检查正文开头的上游提示。
- `strip_ads` 的过滤效果完全取决于视频是否存在带广告关键词的章节标记；上游找不到章节标记时只在正文末尾追加提示，不会实际删除赞助内容。
- `meta` 是上游拼接字符串，不是结构化字段；当作者名含 ` | ` 或上游字段缺失时，拆分结果可能不准确，此时应优先使用原始 `meta`。
