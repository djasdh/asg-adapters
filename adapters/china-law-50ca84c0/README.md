# China Law MCP 适配器

适配器 ID：`china-law-50ca84c0`。

## 上游

- 项目：`thu-lawyer/china-law-mcp`
- 仓库：<https://github.com/thu-lawyer/china-law-mcp>
- 固定版本：PyPI 包 `china-law-mcp==0.1.1`
- 仓库修订：`a8e5a0d9c40cd1f8eda6c144c64176dfb4b7ed24`
- 上游说明：本地 SQLite 法条库，包含 378 部法律、23,995 条现行条文；提供法条检索、按法律和条号读取、引用核验等工具。
- 数据与检索均在本地运行，不调用第三方网络 API，不需要 API key、账号或注册。

## 可用地址

条号沿用上游规则，可传阿拉伯数字或中文条号。

- `china-law-50ca84c0@law=民法典#1254`
  通过 `get_article` 读取具体法条。返回 `law` 对象，`data` 包含法律名、条号和上游返回的条文文本或结构化记录。
- `china-law-50ca84c0@law=食品安全法#148`
  读取食品安全法条文的示例。
- `china-law-50ca84c0@citation=民法典#1254`
  通过 `verify_citation` 核验引用，返回 `citation` 对象，`data.verified` 为布尔值。若上游以工具错误表示条号不存在，则映射为 `OBJECT_NOT_FOUND`。

未声明 `model` 对象：给出的上游材料没有可核验的模型对象或读取工具。

## 检索

搜索能力 ID：`gateway.search:china-law-50ca84c0`。

- 调用上游 `search_statutes(query, top_k)`，适合自然语言法律问题。
- `recallLimit` 会转换为 `top_k`，取值限制在 1 至 10，缺省为 5。
- 仅从上游结果中提取能够识别出“法律名 + 条号”的条文，并生成 `china-law-50ca84c0@law=...` 引用；无法解析的行不会伪造引用。
- 搜索结果是单行文本，不包含换行候选拆分。

`list_laws` 与 `check_citations_in_text` 已按原生工具分别绑定，但当前适配器没有为它们声明独立对象或搜索能力。

## 部署

`gateway.yaml` 使用 `uvx` 启动上游，并在启动时固定包版本：

```bash
uvx --from china-law-mcp==0.1.1 china-law-mcp
```

要求运行环境中有 `uvx`、Python 3.10+，且首次启动能联网下载包。首次运行还会在本地建立 BM25 索引，可能需要数秒。每个上游工具使用独立 MCP stdio 实例，超时设为 60 秒，以覆盖首次启动和索引构建。

## 凭据

不需要任何凭据。配置中未写入密钥、Cookie 或令牌，也未使用 `env:` 占位符。

## 实测情况与限制

- 本适配器未在真实 ASG 网关及实际上游进程中完成端到端联调，以下兼容逻辑基于 README 所列工具签名和 MCP 常见响应结构编写。
- `get_article` 返回纯文本时，适配器将其放入 `data.text`；返回 JSON 或 `structuredContent` 时保留其对象字段。
- 引用核验依赖上游响应中出现可识别的 `verified`、`valid`、`exists` 等布尔字段，或文本中的“有效/无效”“verified=True/False”等标记；无法识别时会返回 `OBJECT_INVALID_RESPONSE`，不会猜测真假。
- 文本形式的搜索结果解析依赖“法律名 + 第N条 + 正文”的行结构；如果上游实际排版不同，搜索结果可能为空，但不会生成不可解析的引用。
- 只调用读取类工具，不执行任何写操作；`verify_citation` 与搜索均按上游只读语义使用。
