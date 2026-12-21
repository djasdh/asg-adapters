# 博萃 BlogDistiller 只读适配器

适配器标识：`yibeigen-blogdistiller-53192239`

本适配器只读访问上游 MCP，仅暴露两类业务对象和一个缓存搜索入口：

- `article`：读取单篇文章正文与元数据。
- `model`：读取平台能力模型与本机引擎环境状态。
- 搜索：检索本机已缓存的历史文章，返回文章候选 `ref`。

不暴露导出写入、PDF 生成、登录同步、任务控制等会改变本机状态或依赖前序会话的能力。

## 业务输入与输出

### 1. 搜索：缓存文章检索

- 搜索入口：`gateway.search:yibeigen-blogdistiller-53192239`
- 业务输入：自由查询词（必填）；可选召回数量 `options.recallLimit`，会被限制在 `1..100`，缺省为 `10`。
- 上游工具：`search_cached_articles`，参数为 `query`、`limit`。
- 输出：成功返回 `{ ok: true, latencyMs, results: [{ ref, text }] }`；失败返回 `{ ok: false, latencyMs, error: { kind: "api", message } }`。
- 中间转换：
  - 仅保留带 `http/https` URL 的缓存条目。
  - 把条目标题、作者、平台、发布时间、摘要清理为单行 `text`，避免换行拆成多个候选。
  - 用文章 URL 生成可直接读取的 `article` 类型 `ref`。
- 说明：这是本机 SQLite 缓存搜索，不是全网搜索；缓存为空或没有匹配项时返回空结果列表，不会联网补抓。

### 2. 对象：`article`

- 引用格式：`yibeigen-blogdistiller-53192239@article=<encodeURIComponent(文章URL)>[&offset=<非负整数>]`
- 业务输入：文章完整 URL；可选 `offset` 表示长文续读的字符偏移。
- 上游工具：`fetch_article`。
- 上游参数：`platform: "auto"`、`enable_noise_filter: true`、`remove_image_watermark: true`、`include_images: true`、`use_cache: true`、`force_refresh: false`、`offset`、`max_chars: 30000`。
- 输出 `data`：
  - `url`、`title`、`author`、`platform`、`publish_time`
  - `content`：Markdown 正文片段，`content_format: "markdown"`
  - `offset`、`truncated`、`next_offset`、`total_chars`、`from_cache`
  - `metadata`：上游 `structuredContent` 原始元数据
- 中间转换：
  - 解码 `article=` 后的 URL，验证为 `http/https`。
  - `ctx.mcp.call("fetch_article")` 的文本内容作为 `content`，`structuredContent` 作为元数据。
  - 若上游返回占位失败文案或 `is_failed`，抛出错误，不把空壳或失败文案当作正文。
  - 长文按 `offset` 分段；`next_offset` 或截断信息生成 `links.next`，仍为同一个 `article` 类型和 URL。
  - 若元数据中的 `platform` 属于已知平台，生成 `links.platform` 指向对应的 `model` 对象；不预取。
- 错误码：地址格式错误为 `OBJECT_INVALID_REF`；登录或 Cookie 类失败为 `OBJECT_AUTH_REQUIRED`；不存在或删除为 `OBJECT_NOT_FOUND`；其余为 `OBJECT_FETCH_FAILED`。

### 3. 对象：`model`

- 引用格式：`yibeigen-blogdistiller-53192239@model=<平台标识>`
- 可用平台标识：`wechat`、`zhihu`、`weibo`、`sina_blog`、`jianshu`、`sohu`、`baijiahao`、`csdn`、`51cto`、`juejin`、`cnblogs`、`custom_urls`。
- 业务输入：平台标识。
- 上游工具：`list_platforms`，无参数。
- 输出 `data`：对应平台的能力模型字段（单篇/目录支持、Playwright 要求、登录要求、URL 示例等），并附带 `environment` 本机引擎状态。
- 中间转换：
  - 从 `list_platforms` 返回的 `platforms` 数组中按 `id` 精确匹配，未匹配则 `OBJECT_NOT_FOUND`。
  - 将同次返回的 `environment` 放入对象数据。
- 说明：平台矩阵是静态能力表；`environment.engine_loaded` 才表示本机抓取引擎是否可用。

## 上游工具与网关绑定

| 网关 source 键 | 上游工具 | 用途 |
| --- | --- | --- |
| `yibeigen_blogdistiller_fetch_article` | `fetch_article` | 读取 `article` 对象 |
| `yibeigen_blogdistiller_search_cached_articles` | `search_cached_articles` | 搜索缓存文章候选 |
| `yibeigen_blogdistiller_list_platforms` | `list_platforms` | 读取 `model` 平台能力模型 |

## 明确不提供的能力

- `pdf` 对象：上游没有只读的 PDF 对象读取工具。生成 PDF 需要 `start_export_task`，属于写操作且受激活门禁约束；`get_export_task` 只能读取已有任务，依赖前序任务 ID，不能冷启动。因此本只读适配器不声明 `pdf` 对象。
- 导出链接、控制导出任务、登录同步、激活等工具均未暴露。
- 面向博主或合集的目录工具需要目标主页或合集，并受激活与登录条件影响，不适合作为通用查询搜索入口，因此未接入。

## 部署

1. 安装可执行 `uv`/`uvx`。`gateway.yaml` 使用固定上游提交启动：
   `uvx --from git+https://github.com/yibeigen/blogdistiller-mcp.git@f0959bd30ba5db7d8f675940cd78424b863747c8 blogdistiller-mcp`
2. 本机准备上游抓取引擎源码。默认探测路径为 `~/.blogdistiller/upstream`，目录下需存在 `backend/app/models.py`；例如：
   `git clone https://github.com/yibeigen/wechat-article-exporter.git ~/.blogdistiller/upstream`
3. 若上游引擎放在其他位置，需要在网关启动环境中设置 `BLOGDISTILLER_REPO_PATH`，或按网关支持的 stdio `env` 方式向上述三个 source 注入该环境变量；本包 `gateway.yaml` 采用默认路径，未写死本机路径。
4. 数据目录默认位于 `~/.blogdistiller/...`，可由上游环境变量覆盖。缓存搜索读取本机 `article_cache.db`。
5. 将 `gateway.yaml` 合并进网关配置并重启网关。`extensions` 键必须保持 `yibeigen-blogdistiller-53192239`，不要改成下划线。

## 凭据要求

- `search_cached_articles`、`list_platforms` 无需外部凭据。
- `fetch_article` 对公开文章无需凭据；部分平台或内容可能需要登录态，失败时适配器会返回 `OBJECT_AUTH_REQUIRED`，但本适配器不发起扫码、不写入 Cookie、不保存凭据。
- 本包不包含用户名、密码、Cookie、Token、激活码或其他实际凭据；`gateway.yaml` 也未包含密钥明文。

## 未实测说明

- 本次未在运行环境中启动上游 MCP、未联网验证示例文章 URL，也未实际验证网关加载与搜索调用。
- 示例文章 URL 用于展示可直接冷启动的 `article` 引用格式；实际可读性取决于上游引擎、网络与目标站点状态。
- `search_cached_articles` 需要本机已有缓存数据；首次部署缓存为空时搜索返回空结果是预期行为。
- `list_platforms` 在引擎缺失时仍会返回平台矩阵，但 `environment.engine_loaded` 为 `false`；`fetch_article` 在引擎未就绪时会失败。
