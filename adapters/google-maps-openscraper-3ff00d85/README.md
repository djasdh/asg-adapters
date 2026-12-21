# OpenScraper Google Maps 适配器

适配器 ID：`google-maps-openscraper-3ff00d85`。平台是 OpenScraper 托管的 Google Maps MCP 服务，适配器身份仅由上述 ID 表示。

## 上游与地址

- 上游：OpenScraper Google Maps MCP Server，仓库 `openscraper-ai/openscraper-google-maps-mcp`，服务版本 `1.0.1`。
- 远端地址：`https://mcp.openscraper.ai/mcp`，传输方式为托管的 Streamable HTTP，不需要本地安装服务。
- 网关已为 `get_balance`、`list_runs`、`list_schedules` 各绑定一个上游工具实例；所有调用均为只读。

## 凭据要求

- 网关通过环境变量 `OPENSCRAPER_API_KEY` 提供 API Key，并以 `Authorization: Bearer <key>` 发送。值应使用 OpenScraper 控制台签发的 `sk_live_...` 密钥，仓库中不包含任何实际凭据。
- 上游文档还支持浏览器 OAuth 2.1；当前网关片段只配置了 API Key 请求头，未实现 OAuth 登录流程。缺少有效凭据时，适配器会返回 `OBJECT_AUTH_REQUIRED`。
- `runs` 和 `schedules` 是账户私有数据，`balance` 是账户额度数据，请按敏感信息管理。

## 可用对象

| 类型 | 引用 | 上游工具 | 说明 |
| --- | --- | --- | --- |
| `balance` | `google-maps-openscraper-3ff00d85@balance=current` | `get_balance` | 当前账户剩余额度。 |
| `runs` | `google-maps-openscraper-3ff00d85@runs=all` | `list_runs` | 当前账户的运行列表，行数据内嵌在对象 `data` 中。 |
| `schedules` | `google-maps-openscraper-3ff00d85@schedules=all` | `list_schedules` | 当前账户的周期运行安排列表，行数据内嵌在对象 `data` 中。 |

这些引用可直接冷启动读取，不依赖先执行搜索或列出工具。适配器把上游 `structuredContent` 原样作为 `data` 返回；若上游仅返回文本，则解析其中的 JSON。遇到工具错误或非对象响应会抛错，不会把错误文本包装成业务对象。

## 能力边界

- 仅接入了材料中可确认无需业务参数即可调用的只读工具。
- 未提供 `get_run`、导出结果、地点、评论或搜索对象：材料没有给出运行 ID 的格式、真实可用的运行 ID，或这些工具的参数 Schema，无法可靠定位和调用。
- 未调用 `run_scrape`、`run_batch`、创建周期任务等会启动抓取或产生费用的写操作。
- 未声明 `provides: ["search"]`，也未提供独立搜索引擎。

## 未实测说明

本次交付未使用真实 OpenScraper 凭据联网验证，因此三个对象的实际返回字段、调用限额和错误文本均以上游实现为准。认证错误分类依据上游错误文本中的常见关键词（如未授权、令牌无效、401/403），非认证错误统一返回 `OBJECT_UPSTREAM_ERROR`。上线前请配置 `OPENSCRAPER_API_KEY` 并分别读取三个引用确认响应。
