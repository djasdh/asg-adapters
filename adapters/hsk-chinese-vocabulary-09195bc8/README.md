# HSK 汉字笔顺适配器

适配器 ID：`hsk-chinese-vocabulary-09195bc8`

## 上游

- 名称：HSK Chinese Vocabulary
- 仓库：`kuibinlin/hsk-mcp-server`
- 固定修订：`5d6fd2d50e74aa634d7c0975eebbc2a3027dc90c`
- MCP 地址：`https://hsk-mcp.linsnotes.com/mcp`
- 传输方式：Streamable HTTP

本适配器只使用上游的 `hsk_how_to_write` 工具，读取汉字或词语的笔顺与书写演示数据。其他词汇查询、频率、同音词、学习集合等工具未接入。

## 对象与地址

对象类型为 `order`，地址格式：

```text
hsk-chinese-vocabulary-09195bc8@order=<汉字或词语>
```

示例：

```text
hsk-chinese-vocabulary-09195bc8@order=好
hsk-chinese-vocabulary-09195bc8@order=学习
```

`resolve` 从地址中直接取出汉字或词语，调用 `hsk_how_to_write`，传入参数 `word`。返回结果优先读取 MCP 的 `structuredContent`；没有该字段时，解析首个文本内容中的 JSON 对象。空内容、工具错误、非 JSON 内容或非对象结果都会作为失败抛出，不会返回空壳数据。

该对象没有分页，也没有可确认的业务关联链接。未提供搜索能力：现有材料只证明存在笔顺工具，未证明存在可对外映射的笔顺搜索结果接口。

## 凭据要求

上游 README 声明该服务公开、免费、无需 API Key 或其他认证，因此网关配置没有设置认证头。本仓库和配置中不包含任何实际凭据。

若上游后续启用限流、访问控制或认证，需要由部署方在 `gateway.yaml` 的传输配置中通过 `env:变量名` 补充相应请求头，并处理 `OBJECT_AUTH_REQUIRED` 一类的失败场景；当前实现不假定这些条件存在。

## 部署

1. 将 `asg-extension.json` 和 `index.mjs` 放入网关的扩展目录。
2. 将 `gateway.yaml` 中的 `search.sources` 与 `extensions` 片段合并到网关配置。
3. 确保网关能够访问 `https://hsk-mcp.linsnotes.com/mcp`。
4. 重新加载网关配置后，使用示例地址直接调用 `resolve`，不需要先执行搜索或建立会话。

该适配器完全通过 `ctx.mcp.call` 访问上游，不依赖 npm 包、本地文件或额外依赖。网关中的上游实例键为 `hsk_chinese_vocabulary_09195bc8_how_to_write`，每个原生工具单独绑定。

## 未实测情况

- 编写时没有向真实上游发起请求，因此未验证当前网络可达性、速率限制、超时表现和实际笔顺响应内容。
- 材料中的工具表在 `hsk_lookup` 处截断，未展示 `hsk_how_to_write` 的完整输入 Schema；当前调用按工具说明和示例传入 `word`。如果线上参数名与 `word` 不同，需要依据实际 Schema 调整。
- 未验证 `hsk_how_to_write` 在不同输入下是否始终返回 `structuredContent` 或文本 JSON；解析失败时会明确报错，不会把展示文本或工具错误当作笔顺对象。
- 该工具说明包含交互式书写视图；适配器只返回其结构化数据，不负责渲染上游界面。
