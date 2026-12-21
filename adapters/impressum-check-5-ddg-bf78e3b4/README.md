# Impressum-Check（§ 5 DDG）单源适配器

- 适配器 ID：`impressum-check-5-ddg-bf78e3b4`
- 上游仓库：`TRW123123/impressum-check-mcp`，修订 `15e49489d5fc4447f0150c2ed5374d2647050bf2`，服务版本 `0.2.0`
- 上游 MCP：Streamable HTTP，JSON-RPC 2.0，经由 `ctx.mcp.call` 只读调用
- 平台与适配器身份分离：目录注册表里的 `platforms`（duckduckgo/ft）与仓库里的 `objects: ["pull-request"]` 是注册表侧元数据；本适配器按上游实际接口只暴露 Impressum 检查结果与必填项目录，不改写注册表字段。

## 业务对象

| 对象 type | 地址格式 | 业务输入 | 输出 | 上游工具 |
|---|---|---|---|---|
| `check` | `impressum-check-5-ddg-bf78e3b4@check=https://example.de` | 一个公开的 `http(s)` 网站地址（首页或 Impressum 页） | 该网站的 § 5 DDG Impressum 文本检查结果；顶层 `links.pflichtangaben` 指向必填项目录 | `check_impressum` |
| `pflichtangaben` | `impressum-check-5-ddg-bf78e3b4@pflichtangaben=ddg` | 固定目录标识 `ddg`，无其他参数 | 单页集合：`data.items` 为 `pflichtfeld=<id>` 引用记录，另附 `stand`、`norm_stand`、`allgemeine_hinweise`、`quellen`、`hinweis`、`scope` | `get_impressum_pflichtangaben` |
| `pflichtfeld` | `impressum-check-5-ddg-bf78e3b4@pflichtfeld=anschrift` | 必填项 `id`（如 `name`、`anschrift`、`email`、`register`） | 单个必填项条目；顶层 `links.pflichtangaben` 指向目录 | `get_impressum_pflichtangaben`（按 `id` 过滤） |

可解析的 `pflichtfeld` 标识以上游目录实际返回为准，当前为：`name`、`anschrift`、`rechtsform_vertretung`、`email`、`schnelle_kontaktaufnahme`、`register`、`aufsichtsbehoerde`、`kammer_beruf`、`ust_id`、`abwicklung`、`audiovisuell`、`verbraucherschlichtung`。

### check 对象

- 输入：`check=<URL>`。地址中 URL 必须以 `http://` 或 `https://` 开头；上游只允许公开的 http/https 地址、80/443 端口，拒绝带用户名/密码的 URL、私有/回环/链路本地等目标，单次检查最多抓取 6 个页面。
- 中间转换：`resolve` 从地址中取出 URL，原样作为 `check_impressum` 的 `url` 参数，不做协议补全或 URL 归一化；上游返回 `structuredContent` 后校验 `host`、`ampel` 为字符串。若上游只返回文本，则尝试按 JSON 解析。
- 输出：保留上游 `structuredContent` 的全部字段：`url`、`host`、`impressum_gefunden`、`impressum_url`、`gefunden_ueber`、`ampel`（`gruen` / `gelb` / `rot`）、`ampel_begruendung`、`felder`（每项含 `id`、`bezeichnung`、`norm`、`geltung`、`status`、`erkannt_an`）、`kernfelder`、`zusammenfassung`、`abgerufene_seiten`、`geprueft_am`、`stand`、`norm_stand`、`allgemeine_hinweise`、`quellen`、`hinweis`、`scope`、`anbieter_hilfe`。
- 关联对象：顶层 `links.pflichtangaben` 指向 `pflichtangaben=ddg`，不预取；`links` 不写入 `data`。
- 说明：上游只做正则/模式文本检查，不返回网站中实际找到的姓名、地址、号码，不做工商登记簿比对，也不是法律意见或防警告信保障；检查结果中的 `felder` 是本次结果的行内数据，没有独立地址。

### pflichtangaben 对象（collection）

- 输入：仅接受 `pflichtangaben=ddg`；其他值返回 `OBJECT_INVALID_REF`。
- 中间转换：调用 `get_impressum_pflichtangaben`（空参数），读取 `structuredContent.pflichtfelder`，将每个条目转为引用记录 `{ref: "impressum-check-5-ddg-bf78e3b4@pflichtfeld=<id>", text: "<bezeichnung> (<norm>)"}`；同时透传目录级的 `stand`、`norm_stand`、`allgemeine_hinweise`、`quellen`、`hinweis`、`scope`。
- 输出：`data.items` 为引用记录数组，不内嵌条目正文；目录一次返回全部条目，无 `next` / `prev` 链接。

### pflichtfeld 对象

- 输入：`pflichtfeld=<id>`，`id` 仅允许小写字母、数字和下划线。
- 中间转换：上游没有按单个字段读取的工具，因此先调用 `get_impressum_pflichtangaben` 取全部条目，再按 `id` 精确匹配，返回该条目本体；未匹配时抛 `OBJECT_NOT_FOUND`。不做模糊匹配，不返回第一项近似结果。
- 输出：上游条目字段 `id`、`bezeichnung`、`norm`、`geltung`、`wann`、`automatisch_pruefbar`、`hinweis`、`quellen`；顶层 `links.pflichtangaben` 指回目录。

## 上游工具与转换汇总

| 上游工具 | 绑定键（gateway.yaml） | 使用方式 |
|---|---|---|
| `check_impressum` | `impressum_check_impressum` | 唯一参数 `url`，直接来自 `check=<URL>`；一次调用即一次对象读取，结果直接作为 `check` 对象的 `data` |
| `get_impressum_pflichtangaben` | `impressum_check_pflichtangaben` | 无参数；`pflichtangaben=ddg` 将其列表转为引用集合，`pflichtfeld=<id>` 用其全表做精确过滤 |

没有声明搜索提供者（`provides` 为空、无 `search_engines`、不导出 `engine`）：上游只有“检查指定网站”和“读取静态必填项目录”两个工具，没有按关键词返回候选的搜索接口，因此不把检查工具包装成搜索。

## 网关部署

1. 将 `asg-extension.json`、`index.mjs` 放入扩展目录，manifest 入口为 `index.mjs`。
2. 将 `gateway.yaml` 片段并入网关配置；两个原生工具各绑定一个 `adapter_only` 实例，均放入 `search.sources`，`extensions` 键严格等于适配器 ID `impressum-check-5-ddg-bf78e3b4`，`mcp_sources` 引用上述两个绑定键。
3. 建议超时：`check_impressum` 60 秒（上游最多 6 次页面抓取，每次抓取 8 秒，另有 DNS 检查），`get_impressum_pflichtangaben` 15 秒。
4. 验证顺序：读取 `pflichtangaben=ddg` → 读取 `pflichtfeld=anschrift` → 读取 `check=https://ki-automatisieren.de`。

### 上游端点说明

- 仓库内 `server.json` 与目录元数据列出的正式地址是 `https://impressum-mcp.ki-automatisieren.de/mcp`，但同一修订的 README 明确写明该地址“尚未部署、目前不存在”，并称已人工验证的公开预览为 `https://impressum-check-mcp.netlify.app/mcp`。
- 因此 `gateway.yaml` 使用已验证的预览地址。若之后确认正式域名已上线，可把两个 source 的 `url` 同时替换为 `https://impressum-mcp.ki-automatisieren.de/mcp`；两处必须一致。

## 凭据要求

- 两个上游工具均无需凭据，无登录、无 API Key；`gateway.yaml` 中不含任何密钥或 `env:` 引用。
- 上游按客户端 IP 做内存限流（尽力而为）：`check_impressum` 约每分钟 10 次，其余调用约每分钟 120 次。超限时上游返回 `isError`，适配器会抛出带上游错误文本的错误。
- 若未来上游改为需要鉴权，应在对应 `transport` 下增加 `headers`，且只能使用 `env:NAME` 占位，不得写入实际凭据。

## 未实测情况

本适配器编写期间未发起真实网络调用，以下均为未实测项：

- 预览地址 `https://impressum-check-mcp.netlify.app/mcp` 的当前可用性仅依据上游 README 中 2026-11-12 的人工验证记录；正式地址是否已部署未知且未被采用。
- 示例 `check=https://ki-automatisieren.de` 依赖该站点可访问、上游限流未触发；若上游抓取失败会以工具错误返回，适配器会原样抛错而非伪造结果。
- 上游返回格式依据所给修订的源码（`structuredContent` 与 `content[0].text`）推导，未对实际 JSON-RPC 响应做回放测试；若上游版本变化导致字段缺失，适配器的 `host` / `ampel` 校验会抛错。
- `pflichtfeld` 的 ID 列表与 `quellen`、`hinweis` 等内容取自该修订的 `src/pflicht.ts`，上游更新后以实际返回为准。
- 未提供 `OBJECT_AUTH_REQUIRED` 分支，因为上游为公开无鉴权服务；若未来引入鉴权，需要补充对应错误映射。
