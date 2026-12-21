# TeleFindr Global Telegram Search ASG 适配器

## 上游与地址

- 上游项目：`clarkai966/telefindr-telegram-mcp`，TeleFindr Global Telegram Search & OSINT。
- 上游远端 MCP：`https://telefindr.com/mcp`（Streamable HTTP）。
- 适配器 ID：`telefindr-global-telegram-search-osi-bea52ebd`。
- 平台身份 `telegram` 与本适配器身份分开；对象引用统一使用上述适配器 ID，不占用 `web`、`file` 等平台命名空间。

## 部署

将 `gateway.yaml` 片段并入网关配置并重载网关。片段把远端 MCP 的原生工具 `search_global_telegram` 绑定为 `telefindr_global_search`，并声明为 `adapter_only`，只供本扩展的解析器和搜索入口调用。

上游是远程 HTTP 端点，不需要本地 `npx` 安装；仓库不是已发布的 npm 包，材料也没有给出可直接使用的固定 npm 版本，因此没有配置本地 stdio 启动。

材料中的工具名同时出现 `search_telegram` 与 `search_global_telegram`。本适配器选择后者作为绑定名；若实际网关发现的上游工具名是另一个，只需调整 `gateway.yaml` 中的 `tool` 字段，JS 仍按来源名 `telefindr_global_search` 调用。

## 凭据要求

根据上游 README，远端端点无需安装、无需 API Key，属于公开可读数据源。适配器不读取或写入任何密钥，配置文件也没有密钥占位符。若上游后续对搜索或配额施加限制，可能出现远端错误；适配器会把工具错误作为失败返回，不会把错误文本伪装成对象。

## 能力与调用方式

### 搜索入口

- 引擎 ID：`gateway.search:telefindr-global-telegram-search-osi-bea52ebd`。
- 调用 `search_global_telegram(query, lang, limit)`，每次只读。
- 默认语言为 `en`，支持上游文档列出的 `en`、`ru`、`ar`、`es`、`pt`、`fa`；可通过搜索选项 `lang` 指定。
- 未指定召回数时使用上游文档默认值 `8`，适配器把传入值限制在 `1` 至 `50`。
- 只输出能从上游结果中确认类型和标识的行：频道/群组需要有公开 `t.me` 用户名，文件需要受支持的 TeraBox、Google Drive 或 MEGA 链接。
- 每条结果文本为单行；调用失败返回 `{ok:false, latencyMs, error:{kind:"api", message}}`。

### 对象

- `channel=<公开用户名>`：示例 `telefindr-global-telegram-search-osi-bea52ebd@channel=telegram`。
- `group=<公开用户名>`：示例 `telefindr-global-telegram-search-osi-bea52ebd@group=grammyjs_chat`。
- `file=<URL 编码后的云盘链接>`：示例为公开 Google Drive 示例文件的编码链接；标识必须是 `terabox.com`、`drive.google.com`、`docs.google.com` 或 `mega.nz` 域名下的 `http(s)` 链接。

解析时无需先搜索或预热会话：适配器从地址中取出用户名或云盘链接，依次用六种文档语言调用精确查询，再在结果中核对对象类型和标识。频道/群组返回 `username`、由上游用户名构成的 `t.me` 地址及完整 `raw`；文件返回命中的规范化链接及 `raw`。找不到时抛出 `OBJECT_NOT_FOUND`，地址格式无效时抛出 `OBJECT_INVALID_REF`。`raw` 保留上游原始行，避免假定未公开的指标字段名。

## 未实测与限制

- 编写时没有联网调用 `https://telefindr.com/mcp`，因此没有实测搜索返回结构、响应时间、限流或示例引用是否确实被索引。
- 材料只给出了工具名、参数签名和功能描述，没有给出完整响应 Schema。实现兼容 `structuredContent`、JSON 文本、围栏 JSON 和逐行文本；结构化数据通过通用的首个对象数组定位结果行，不依赖特定字段名。若上游返回其他嵌套形式或纯文本行中缺少可识别链接/类型词，该行会被忽略，搜索可能返回空列表，对象解析可能返回 `OBJECT_NOT_FOUND`。
- 上游没有提供按 ID 直接读取频道、群组或文件的工具；对象解析依赖搜索能够命中该精确标识。若目标未被索引、排名超出前 8 条，或类型元数据缺失，冷启动解析会失败。
- 频道与群组共用 Telegram 公开用户名格式，必须依赖上游返回的类型字段，或逐行文本中的 `channel`、`group`、`supergroup`、`chat` 词来判断；无法判断时不会猜测类型。
- 示例中的 `telegram`、`grammyjs_chat` 是公开 Telegram 用户名，Google Drive 示例是公开示例文件；它们只用于展示地址格式，未验证是否在 TeleFindr 索引中。
- 仅使用只读搜索工具；未绑定或调用 `get_crypto_ca_and_channel_audit_guide`，也未实现任何写操作。
