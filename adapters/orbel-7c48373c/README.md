# ORBEL 东南亚投资法问答适配器

## 上游

- 上游项目：ORBEL（`graids/orbel-mcp`）
- 上游仓库：https://github.com/graids/orbel-mcp
- 上游站点：https://orbellegal.com/
- 远端 MCP 地址：https://orbellegal.com/mcp
- 传输方式：Streamable HTTP
- 适配器 ID：`orbel-7c48373c`

ORBEL 提供东南亚投资法常见问题的简短回答，并注明所依据的法律及核查日期。其内容是一般法律信息，不构成法律建议。

## 地址与凭据

- MCP 地址：`https://orbellegal.com/mcp`
- 凭据要求：无需 API Key 或其他认证信息。
- 部署时不需要配置上游密钥；若网关自身需要认证，由网关另行管理。

## 对象与调用链

本适配器声明一个可独立寻址的业务对象：`answer`。

支持的引用形式：

- `orbel-7c48373c@answer=id:<答案 ID>`：直接调用 `get_answer`。答案 ID 来自 ORBEL 搜索结果。
- `orbel-7c48373c@answer=q:<司法辖区>/<URL 编码问题>`：先调用 `search_questions` 取得匹配答案的 ID，再调用 `get_answer`。适用于只有问题、没有预先保存 ID 的冷启动读取。示例中的引用均为这种形式。

解析器会校验地址编码和答案响应格式。找不到匹配答案时返回 `OBJECT_NOT_FOUND`，地址格式错误时返回 `OBJECT_INVALID_REF`。上游错误或返回格式无效时按失败处理，不会当成正常答案。

上游 `get_answer` 的响应字段会保留在对象数据中，通常包括答案正文、所依据的法律和最后核查日期。

`law` 未声明为独立对象：现有材料只说明答案会列出所依据的法律，没有给出独立的法律检索工具、法律 ID 格式或可冷启动的法律地址，因此不生成无法解析的法律引用。法律信息随 `answer` 数据返回。

## 搜索

搜索入口 ID：`gateway.search:orbel-7c48373c`。

- 查询写明司法辖区，可使用 `Myanmar: <问题>` 或 `Indonesia：<问题>` 形式，也可以直接在问题中提及东南亚国家名称。
- 未识别司法辖区时返回 `input` 类错误，不猜测辖区。
- 搜索内部调用 `search_questions`。若结果条目包含答案 ID，引用使用 `id:` 形式；否则使用由问题与辖区组成的 `q:` 形式。
- 搜索结果文本会合并为单行；`recallLimit` 控制最多返回的候选数量。

## 部署

1. 将本目录中的 `asg-extension.json`、`index.mjs` 放入 ASG 扩展目录，并加载对应的 MCP 安装配置。
2. 将 `gateway.yaml` 片段合并到网关配置。搜索源名称使用 `orbel_7c48373c_` 前缀，扩展键为 `orbel_7c48373c`。
3. 两个上游工具分别绑定到 `orbel_7c48373c_search_questions` 和 `orbel_7c48373c_get_answer`，并都列入扩展的 `mcp_sources`。
4. 上游为远端 HTTP 服务，不需要本地 npm 包或启动子进程。

## 未实测与限制

- 本适配器依据提供的 ORBEL 文档和服务器元数据编写，未在真实网络环境中实测。
- 工具名 `search_questions`、`get_answer` 来自上游说明；调用参数采用文档所述语义对应的 `{ question, jurisdiction }` 与 `{ id }`。
- 搜索结果是按可能的结果数组字段（如 `results`、`answers`、`questions`、`items`）和常见 ID、问题、摘要字段进行兼容解析。若上游实际返回结构与这些字段不同，需要根据真实响应调整解析。
- 未实现 `law` 独立对象，原因见上。
- 搜索问题文本会被 ORBEL 记录，请勿提交保密信息或个人敏感信息。
- 本适配器只读，不调用任何上游写操作。
