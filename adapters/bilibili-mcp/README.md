# Bilibili MCP 适配器（ASG V2）

将上游 `adoresever/bilibili-mcp` 封装为 ASG V2 搜索源与只读业务对象扩展，全程只经宿主 `ctx.mcp.call` 调用上游已绑定的 MCP 工具，不直连 B 站 API。

## 上游与平台

- 上游：<https://github.com/adoresever/bilibili-mcp>，固定提交 `1521d19d4118bfe23e08ec4c7702991c5f9de0ba`（2026-03-11，MIT）。
- 平台：`bilibili`（B站 / 哔哩哔哩）。
- 适配器命名空间：`bilibili-mcp`；搜索源：`gateway.search:bilibili-mcp`。
- 无外部后端与 `setup`；仅声明并调用宿主 `mcp` 服务。

## 交付文件

- `asg-extension.json`：V2 manifest（搜索源、5 个对象类型、`services: ["mcp"]`）。
- `index.mjs`：单文件 ESM 入口，导出 `engine` 与 `resolve`，无第三方依赖。
- `gateway.yaml`：需合并到现有网关配置的搜索源绑定与扩展 `mcp_sources` 白名单。
- `README.md`：本说明。

## 搜索与业务对象

- 搜索类别：`videos`（原生视频搜索，`requiresQuery: true`），查询词作为关键词搜索 B 站视频，召回量默认 10、上限 50；结果为 `bilibili-mcp@video=<bvid>` 候选及展示标题/元信息。
- 对象类型与地址（`<bvid>` 为真实 BV 号，`<uid>` 为真实数字 UID）：

| 对象类型 | 地址示例 | 说明 | 上游工具（隐藏于适配器内） |
| --- | --- | --- | --- |
| `video` | `bilibili-mcp@video=BV1uNk1YxEJQ` | 视频详情（主对象） | `bili_video_info` |
| `video.comments` | `bilibili-mcp@comments=BV1uNk1YxEJQ` | 视频热门评论集合 | `bili_comments` |
| `video.subtitle` | `bilibili-mcp@subtitle=BV1uNk1YxEJQ` | 视频字幕全文 | `bili_subtitle` |
| `video.danmaku` | `bilibili-mcp@danmaku=BV1uNk1YxEJQ` | 视频弹幕集合 | `bili_danmaku` |
| `user` | `bilibili-mcp@user=123456` | 用户资料 | `bili_user_info` |

- 关系：`video` 的 `links` 含 `comments` / `subtitle` / `danmaku`，指向同一 `<bvid>` 的对应对象；这三个对象均通过 `links.video` 指回主对象。`user` 按真实 UID 独立冷启动读取。
- 所有对象均可由上述稳定 ref 直接冷启动读取；无字幕时返回 `OBJECT_NOT_FOUND`，不伪造内容。

## 部署

1. 准备上游代码并安装依赖（Python 3.10+）：在上游目录执行 `pip install -r requirements.txt`（按上游要求）。
2. 将 `asg-extension.json` 与 `index.mjs` 放入 `data/extensions/bilibili-mcp/`。
3. 将 `gateway.yaml` 的 `search.sources` 与 `extensions.bilibili-mcp` 合并入现有网关配置；把 6 处 `args` 中的 `/path/to/bilibili-mcp/mcp_server.py` 替换为上游脚本绝对路径，并按需将 `command` 改为虚拟环境的 `python`。
4. 重启网关（本扩展不要求 `extensions install` 后端安装步骤）。
5. 验收调用示例：搜索类别 `videos`，选择源 `gateway.search:bilibili-mcp`；对象读取 ref 使用上表示例。

## 凭据与可用条件

- `bili_search` 不要求登录，缺凭据时搜索仍可用。
- `video` / `video.comments` / `video.subtitle` / `video.danmaku` / `user` 对应的上游工具会读取上游目录下的 `bili_credential.json`；未登录时上游返回工具级错误，适配器识别为认证错误（搜索侧 `SEARCH_AUTH_REQUIRED`，对象侧 `OBJECT_AUTH_REQUIRED`），不返回伪造数据。
- 登录需按上游方式（`bili_login` 扫码流程或上游 `bili_login.py`）在**上游仓库目录**完成，凭据文件由上游管理；本适配器不读取、不保存凭据，也无需 `secrets.yaml`。
- 如上游目录或脚本路径未替换、依赖未安装、或网关未配置对应 `mcp_sources`，调用分别表现为上游不可用或 MCP 来源未授权错误。

## 错误与无状态约定

- 适配器只提取事实并经 ASG 既有端口归一化：`ctx.mcp.call` 抛出的取消/超时/来源拒绝/上游错误类别会保留；`isError: true` 工具错误经文本证据识别认证（含“未登录/登录/credential”等）否则归 `unknown`；业务 JSON 的 `success:false` / `error` 归业务错误；非法 JSON 或结构归 `invalid_response`。
- 对象读取抛稳定错误码（`OBJECT_INVALID_REF`、`OBJECT_NOT_FOUND`、`OBJECT_AUTH_REQUIRED`、`OBJECT_TIMEOUT`、`OBJECT_ABORTED`、`OBJECT_DENIED`、`OBJECT_UNAVAILABLE`、`OBJECT_INVALID_RESULT`、`OBJECT_UPSTREAM` 等）。
- 不保存跨请求搜索状态，不缓存/回放结果，不向上游执行写操作工具。

## 实测情况

- 已通过 `node --check index.mjs` 语法检查。
- 已通过网关仓库 `oxlint`（`complexity` 上限 7）检查，适配器所有函数圈复杂度均不超过 7。
- 已通过仓库 `parseManifest` 解析 `asg-extension.json`，并通过 `yaml` + 仓库 `settingsSchema` 校验 `gateway.yaml`（6 个来源绑定、6 项 `mcp_sources`）。
- 已用 Node 直接导入 `index.mjs` 验证导出 `engine` / `resolve` 及 `engine.capabilities()` 返回 `videos`。
- 未在本机安装上游 Python 依赖或执行真实登录，因此未做真实上游调用验收；上游连通性、凭据与真实返回由主代理独立验收。
