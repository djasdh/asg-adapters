# CiteStamp 适配器（citestamp-e9ef1f5a）

## 上游与地址

- 上游：CiteStamp，注册名 `com.citestamp/citestamp`，版本 `1.4.0`。
- 地址：`https://mcp.citestamp.com/mcp`，传输方式为 Streamable HTTP。
- 数据：CC0 引文图谱；核查结果来自 Crossref、DataCite、doi.org、PubMed 等公开来源，撤稿登记来自 Retraction Watch 的定期导出。
- 上游仓库：<https://github.com/citestamp/mcp>。

## 对象与能力

- `paper`：`citestamp-e9ef1f5a@paper=<DOI>`。先生成 `check_reference` 核查，再用 `retraction_listing` 的 `limit: 0` 读取撤稿登记计数。示例：`citestamp-e9ef1f5a@paper=10.1038/nature14539`。
- `citation`：`citestamp-e9ef1f5a@citation=<URL 编码的引文>`。将解码后的原文交给 `check_reference`，适合核查按原样书写的参考文献。示例中的引文是 `Deep learning. Nature 521, 436-444 (2015). doi:10.1038/nature14539`。
- 本适配器仅做只读查询，不提供搜索、写入或图谱遍历分页，因此未声明 `search` 引擎。
- 上游返回的 `found`、`confirm`、`not found`、`couldn't check` 等状态原样保留在 `reference_check` 中，不在适配器内改写；撤稿计数原样保留在 `retraction` 中。未列入撤稿导出不等于出版商记录未撤稿，未找到也不证明作品从未发表。

## 部署

- 纯远端配置，无需本地安装或启动命令，也不添加任何 npm 依赖。
- `gateway.yaml` 为 `check_reference` 和 `retraction_listing` 各绑定一个独立 MCP 实例，均标记 `adapter_only: true`，并在扩展的 `mcp_sources` 中引用。
- 超时为每次工具调用 30 秒；两个对象都按确定性地址冷启动读取，不依赖先前的搜索或会话状态。

## 凭据与限额

- 匿名可用，不需要登录或 API Key；上游说明为每个 IP 每分钟 10 次请求。
- 如持有 Pro 令牌，可在网关的对应传输配置中加入 `headers: { Authorization: "env:变量名" }`，变量中存放 `Bearer <令牌>`。没有令牌时不要添加该请求头，错误令牌会直接返回 401，不会静默降级为匿名。
- 配置文件与本说明均不包含实际凭据。

## 未实测与注意事项

- 本次未对线上端点发起实际请求；示例 DOI 和引文是公开可识别的样例，但未在本次环境中验证其当前返回状态。
- 提供的节选只有工具说明，没有机器可读的输入 Schema 和输出 Schema。实现按说明语义使用 `reference`、`doi`、`limit` 参数，并兼容 `structuredContent` 或文本 JSON 响应；部署前应以实际 `tools/list` 结果核对参数名。
- `paper` 依赖两次上游调用；任一调用返回错误都会抛出 `OBJECT_UPSTREAM`，鉴权类错误标记为 `OBJECT_AUTH_REQUIRED`，不会把工具错误包装成论文数据。
- 未实现稳定的跨对象 `links`：节选未给出可核验的边标识或响应字段，避免生成不可解析的引用。
