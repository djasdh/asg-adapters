# 中国广告文案合规规则适配器

适配器 ID：`chinese-ad-copy-compliance-checker-1bb8a59d`。平台来源与适配器身份分开：上游仓库位于 GitHub 的 `xmg221221/cn-compliance-mcp`，本适配器仅以 `law` 对象暴露其中的只读规则数据。

## 上游与地址

- 上游：`io.github.xmg221221/cn-compliance`（Chinese Ad Copy Compliance Checker）
- 仓库：`https://github.com/xmg221221/cn-compliance-mcp`
- 托管地址：`https://buxianliu.com/mcp-http`
- 传输方式：Streamable HTTP
- 凭据：默认匿名访问，托管端说明为每个 IP 每天 10 次工具调用，无需注册；`initialize` 和 `tools/list` 不计入。付费额度和密钥签发方式见上游页面，本适配器未配置密钥。节选未给出付费密钥的请求头名称，因此没有猜测或写入鉴权头。

## 部署

将 `gateway.yaml` 合入网关配置。它把三个原生只读工具分别绑定为独立 MCP 实例：

- `get_platform_rules` → `cn_ad_compliance_platform_rules`
- `list_banned_words` → `cn_ad_compliance_banned_words`
- `explain_violation` → `cn_ad_compliance_explain_violation`

运行环境只需能访问 `https://buxianliu.com/mcp-http`，不需要安装本地包。适配器只读，不调用检查、改写或批量检查工具，也不调用任何写操作。

## 对象与示例

对象类型为 `law`，支持三种可独立冷启动读取的地址：

- `chinese-ad-copy-compliance-checker-1bb8a59d@law=platform:xiaohongshu`：读取指定平台的审核规则。平台取值为 `xiaohongshu`、`douyin`、`wechat`、`toutiao`、`baijiahao`，调用 `get_platform_rules`。
- `chinese-ad-copy-compliance-checker-1bb8a59d@law=word:国家级`：读取单个词语或短语的违规解释，调用 `explain_violation`。地址中的中文可由实现进行百分号编码。
- `chinese-ad-copy-compliance-checker-1bb8a59d@law=rule:广告法`：按规则名称关键词读取违禁词表，调用 `list_banned_words`。

无凭据可先尝试平台规则或规则词表示例。若匿名日额度耗尽，或上游限制访问，错误会作为对象错误或搜索失败返回，不会把错误文本当作规则对象。

## 搜索

搜索入口 `gateway.search:chinese-ad-copy-compliance-checker-1bb8a59d` 调用 `list_banned_words`，以查询词作为 `rule` 参数筛选规则词表。若返回数据中有可识别的词条对象，会生成 `law=word:<词语>` 引用；没有识别到词条时，会对较短的查询词尝试一次 `explain_violation`；仍有结构化规则数据时返回 `law=rule:<关键词>` 引用。结果文本被压成单行，`links` 未额外生成。搜索范围是违禁词和规则说明，不是对全部法律条文做全文检索。

## 未实测与已知限制

本文件依据任务提供的仓库说明、工具 Schema 和节选编写，未连接真实托管端点执行验证。上游没有在节选中给出各工具完整响应示例，因此实现同时接受 `structuredContent` 和文本内容中的 JSON，并通过常见词条字段名提取词语；若实际字段结构不同，词条级搜索可能退回为规则级结果，需要按真实响应调整。匿名额度按 IP 计算，网关共享出口 IP 时可能更快触发限额。抑制规则未启用，辅助函数保持低圈复杂度。
