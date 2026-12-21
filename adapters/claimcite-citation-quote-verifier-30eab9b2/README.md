# claimcite-citation-quote-verifier-30eab9b2

本扩展包适配上游 `claimcite` MCP 服务，对外只提供一个业务对象：`citation`。该对象表示对单条引文执行一次核查后得到的报告。

## 业务输入

引用地址格式：

```text
claimcite-citation-quote-verifier-30eab9b2@citation=<目标>[?quote=<URL编码文本>&lang=zh|en]
```

目标支持三种精确标识：

- `doi:<DOI>`，例如 `doi:10.1038/nature14539`
- `pmid:<数字 PMID>`，例如 `pmid:26017442`
- `arxiv:<arXiv ID>`，例如 `arxiv:1706.03762`

可选参数：

- `quote`：待核对的一段引文，必须进行 URL 编码。适配器会把引文与目标标识拼成上游可解析的文本。引文内不要包含其他 DOI、PMID、arXiv、URL 等引用标识，否则上游会解析出多条引用，适配器将返回 `OBJECT_INVALID_REF`。
- `lang`：上游报告语言，仅支持 `zh` 或 `en`，默认 `zh`。

可直接读取的示例：

```text
claimcite-citation-quote-verifier-30eab9b2@citation=doi:10.1038/nature14539
```

带引文和语言的示例：

```text
claimcite-citation-quote-verifier-30eab9b2@citation=doi:10.1038/nature14539?quote=human-level%20control&lang=en
```

上游证据没有提供价格、费用或定价查询工具或字段，因此本包不声明 `price` 对象，也不伪造价格数据。上游证据没有提供搜索、列表或按标题候选检索工具，因此本包不声明 `provides:["search"]`，不提供搜索入口。

## 业务输出

`resolve` 返回：

```json
{
  "type": "citation",
  "data": {
    "query": {
      "kind": "doi",
      "id": "10.1038/nature14539",
      "quote": null,
      "lang": "zh"
    },
    "summary": {},
    "coverage": {},
    "finding": {}
  }
}
```

字段说明：

- `query`：本次读取使用的目标类型、标识、引文和语言。
- `summary`：上游 JSON 报告的 `summary`，不存在时为 `null`。
- `coverage`：上游 JSON 报告的 `coverage`，不存在时为 `null`。
- `finding`：上游 `findings` 数组中的唯一一条核查结果。其内部字段以上游实际返回为准，通常包括核查状态、是否存在、是否撤稿、登记的文献记录、标题/年份/作者匹配情况、引文匹配结果及错误说明等。

本对象不附带 `links`。如果上游报告显示目标不存在、无法访问或核查未完成，这些情况体现在 `finding` 的状态或错误字段中；只有无法取得合法报告结构时才抛出对象错误。

## 上游工具与中间转换

实际绑定的上游工具只有：

- `check_citations`

调用参数：

```json
{
  "text": "构造出的引文文本",
  "format": "json",
  "lang": "zh 或 en",
  "web": false,
  "search": false,
  "no_cache": false
}
```

`index.mjs` 完成的转换：

1. 解析地址中的 `citation=` 部分，校验并规范化 `doi`、`pmid`、`arxiv` 目标。
2. 解析 `quote` 和 `lang` 查询参数。
3. 把目标和可选引文拼成上游可识别的文本，例如 `doi:10.1038/nature14539` 或 `「引文文本」 doi:10.1038/nature14539`。
4. 调用 `ctx.mcp.call('claimcite_check_citations', args)`，只读请求上游。
5. 读取上游 `content[0].text` 中的 JSON，也兼容 `structuredContent`；校验其中存在 `findings` 数组且恰好只有一条结果。
6. 将结果整理为 `query`、`summary`、`coverage`、`finding`。

上游证据中还存在 `check_files`，但该工具读取的是 MCP 服务进程所在机器上的本地文件路径，不适合作为远程可寻址业务对象读取，因此本包未绑定、未暴露。

## 错误语义

适配器可能抛出的对象错误码：

- `OBJECT_INVALID_REF`：地址格式错误、标识格式不支持、`lang` 非法、引文引号无法安全编码，或输入解析出多条引用。
- `OBJECT_INVALID_RESPONSE`：上游没有返回合法 JSON 文本，或返回结构缺少 `findings` 数组。
- `OBJECT_AUTH_REQUIRED`：上游或传输层错误文本表明需要认证、令牌或无权限。
- `OBJECT_UPSTREAM_ERROR`：上游工具返回 `isError: true` 且不是认证类错误。

网络连接失败、超时等传输层异常会原样上抛，由网关处理。

## 部署

`gateway.yaml` 使用上游清单中声明的 PyPI 包 `claimcite` 0.11.1，通过 `uvx` 启动 stdio MCP 服务：

```yaml
command: uvx
args: ["--from", "claimcite==0.11.1", "claimcite", "mcp"]
```

部署条件：

- 运行网关的机器需要安装 `uv`/`uvx`。
- 需要允许访问 PyPI 以下载或解析包，以及允许访问 PubMed、Crossref、OpenAlex、arXiv 等公开学术数据源。
- stdio 模式下不需要 Apify API Token。
- 上游会使用本机缓存目录保存查询结果；只读文件系统或缓存不可用时，上游会尝试跳过缓存继续查询。

## 凭据要求

默认 `gateway.yaml` 使用本地 `uvx` stdio 启动，不需要 Apify 凭据。

上游还提供托管远端 MCP 地址：
`https://schematic-boletus-5iu--claimcite-citation-verifier.apify.actor/mcp`

如果改用远端传输，必须提供 Apify API Token，并按上游要求放在 `Authorization` 请求头中，值为 Bearer 形式。网关配置中只能使用 `env:变量名` 引用环境变量，例如把完整请求头值放入 `APIFY_AUTH` 环境变量，再配置 `Authorization: "env:APIFY_AUTH"`。本包默认配置没有使用远端地址，也没有写入任何实际凭据。

## 未实测与限制

- 本包没有在本环境中进行实际 MCP 调用或联网验证。
- 示例 DOI `10.1038/nature14539` 用于说明地址格式，未在本环境实测其最终核查结果。
- `uvx` 启动方式未在目标网关环境中实际拉起验证。
- 远端 Apify 托管地址及其令牌鉴权未实测。
- 本包只支持单条 DOI、PMID、arXiv 引文及其可选引文核对；不支持网页链接、本地 `xerj://`、本地 `corpus://` 或文件路径引用。
- 本包不提供搜索、分页、批量文件核查、价格查询或对象间关联读取。
