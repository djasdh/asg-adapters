# wechat-articles-jj

微信公众号文章的 ASG 单源适配器。平台为微信公众平台，适配器身份为 `wechat-articles-jj`；仅提供只读文章对象，不提供搜索。

## 上游

- 项目：[jj-cheng25/weixin-articles-mcp](https://github.com/jj-cheng25/weixin-articles-mcp)
- 固定修订：`060fb3dd7e41d1c0950a19bc1367d66a6881f915`
- Python 包名与版本：`weixin-articles-mcp==0.1.0`（依据上游 `pyproject.toml`）
- 入口命令：`weixin-articles-mcp`
- 使用的工具：仅 `read_article(url)`；未调用任何写操作。

上游通过公开网页读取公众号文章，返回 MCP 内容块：第一个文本块包含元数据和 Markdown 正文，其后可能包含图片块、视频标记文本块和关键帧图片块。本适配器只保留文本块，不返回图片或视频二进制数据。

## 对象与地址

对象类型：`article`。

地址格式：

```text
wechat-articles-jj@article=<文章URL>
```

示例：

```text
wechat-articles-jj@article=https://mp.weixin.qq.com/s/cexkyzQBRDG3uIF6g5cEbQ
```

`<文章URL>` 可以原样书写，也可以整体进行百分号编码。当前仅接受主机为 `mp.weixin.qq.com`、路径为 `/s` 或 `/s/...` 的文章链接；`http` 会规范化为 `https`，URL 片段会被移除。不支持其他主机、自定义端口或其他路径类型。

解析成功返回：

```json
{
  "type": "article",
  "data": {
    "url": "规范化后的文章 URL",
    "content": "上游全部文本块以空行连接后的内容"
  }
}
```

对象不包含 `links`；上游返回的图片块不纳入对象。不提供全文搜索、公众号订阅、历史文章列表或分页能力。

## 部署

网关片段见 `gateway.yaml`。唯一的原生工具实例为 `wechat_articles_jj_read_article`，绑定上游 `read_article`，扩展 `wechat-articles-jj` 引用该实例。

运行环境需要可用的 `uv`/`uvx`。网关启动命令为：

```text
uvx --from weixin-articles-mcp==0.1.0 weixin-articles-mcp
```

首次运行会下载 Python 包及其依赖，并且需要能够访问 PyPI、微信公众号文章页面及上游可能访问的其他媒体域名。网关超时设为 120 秒，因为上游处理文章内图片或视频时可能较慢。基础包即可返回文章文本；上游的视频关键帧功能依赖额外可选依赖和系统 `ffmpeg`，本适配器不返回这些媒体内容。

## 凭据要求

不需要任何凭据、Cookie、Token 或环境变量。上游只读取公开可访问的文章 URL，不执行登录或绕过验证。若文章被删除、不可公开访问，或遇到微信的人机验证/反爬限制，适配器会返回读取失败错误，而不会伪造文章对象。

错误码：

- `OBJECT_INVALID_REF`：地址不是受支持的 `article=<文章URL>` 形式，或 URL 主机、路径不合法。
- `OBJECT_NOT_FOUND`：上游错误文本表明文章不存在、已删除或无法访问。
- `OBJECT_UNAVAILABLE`：其他上游错误、传输失败或响应中没有文章文本。

## 未实测说明

本适配器尚未对真实 MCP 服务、网关和在线文章链接执行端到端实测。以下行为仅依据上游 README 和 `pyproject.toml` 实现，尚未验证：

- PyPI 上 `weixin-articles-mcp==0.1.0` 当前是否可安装，以及 `uvx` 启动是否正常；
- `read_article` 首个文本块的实际排版和元数据格式；
- 上游失败时是否稳定返回以 `Error:` 开头的单个文本块，以及错误文本的具体内容；
- 示例文章链接当前是否仍公开可用，其他 `/s` 链接形式是否都被上游支持；
- 遇到反爬、验证码、已删除文章时的实际错误分类和响应时间。

适配器未修改上游，也未验证图片、视频关键帧或视频号元数据的读取效果；这些非文本块不会进入 `article` 对象。
