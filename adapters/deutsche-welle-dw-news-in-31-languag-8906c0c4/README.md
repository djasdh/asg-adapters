# 德国之声 DW 新闻适配器

- 适配器 ID：`deutsche-welle-dw-news-in-31-languag-8906c0c4`
- 上游：非官方只读 MCP 服务 `mohammad-abbasi-sh/dw-mcp`，PyPI 包 `dw-mcp==0.1.0`
- 上游仓库：https://github.com/mohammad-abbasi-sh/dw-mcp
- 上游数据来源：德国之声 DW 官方站点地图及服务端渲染页面；与 dw.com 无隶属关系
- 许可提示：上游采用 PolyForm Noncommercial 1.0.0，商业使用需另行取得许可

## 地址与对象

适配器地址均以本适配器 ID 开头，`@` 后为对象地址：

- `deutsche-welle-dw-news-in-31-languag-8906c0c4@article=<URL 编码的 dw.com 链接>`
  - 读取一篇 DW 文章的标题、日期、正文等上游返回字段。
  - 链接可带协议，也可使用 `/en/...` 形式的站内相对路径；仅接受 `dw.com` 及其子域名。
- `deutsche-welle-dw-news-in-31-languag-8906c0c4@news=<语言代码>`
  - 读取指定语言的最新新闻标题集合，`data.items` 中的每个条目都是可独立解析的 `article` 引用。
  - 文档明确支持的语言代码示例包括 `en`、`de`、`fa-ir`、`fa-af`；波斯语没有单独的 `fa`。

`article` 的示例地址使用 DW 公开页面演示 URL 编码格式。实际文章地址应以 `news` 集合或搜索结果中返回的链接为准。

## 搜索

提供搜索入口 `gateway.search:deutsche-welle-dw-news-in-31-languag-8906c0c4`，调用上游 `dw_search_news`，默认搜索英文版近期新闻标题，返回 `article` 引用。该搜索只过滤近期标题，不是 DW 全站归档搜索；召回数量由 `options.recallLimit` 控制并限制在 1 到 50。

## 部署

`gateway.yaml` 为三个上游原生工具分别绑定独立实例：`dw_headlines`、`dw_search_news`、`dw_get_article`，均通过以下 stdio 命令启动：

```bash
uvx dw-mcp==0.1.0
```

运行环境需要可用的 `uvx`、Python 3.10 及以上版本，并能访问 PyPI 与 dw.com。每个工具实例超时设置为 30000 毫秒。

## 凭据要求

无需 API Key、账号或登录。上游仅访问公开数据。本文件不包含任何实际凭据；若部署环境需要代理或网络出口策略，由运行环境自行配置。

## 未实测与限制

- 本适配器未在真实网关中联调，也未对实时 DW 站点执行端到端实测。
- 上游响应字段未在任务材料中给出完整 Schema，适配器按常见字段名兼容 `structuredContent` 或 JSON 文本，并对缺失链接、缺失标题、非 dw.com 链接和空文章内容报错。
- `dw_headlines` 只返回最新标题，`news` 集合不提供跨页翻页；最多请求 50 条。
- 上游说明指出直播博客和视频页面可能只有很少或没有正文。
- 搜索仅覆盖英文版近期标题；其他语言可通过 `news=<语言>` 读取标题集合，但本适配器未为搜索入口开放语言切换参数。
- 上游站点或工具响应格式变化可能导致解析失败，此时适配器返回上游格式错误或搜索失败状态。
