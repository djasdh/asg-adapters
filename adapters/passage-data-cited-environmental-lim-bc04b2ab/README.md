# Passage Data 物种保护状态适配器

## 上游

- 服务：Passage Data — cited environmental limits
- 注册名：`io.github.kedu21-beep/passage-data`
- MCP 地址：`https://passage-data.com/mcp`（Streamable HTTP）
- 使用的原生工具：`find_designations`
- 能力范围：查询一个物种在各已收录保护名录中的状态及条文引用。

## 对象与地址

本适配器声明一个可独立寻址的业务对象：`species`。

地址格式：

```text
passage-data-cited-environmental-lim-bc04b2ab@species=<URL 编码的物种学名>
```

示例：

```text
passage-data-cited-environmental-lim-bc04b2ab@species=Myotis%20lucifugus
passage-data-cited-environmental-lim-bc04b2ab@species=Emydoidea%20blandingii
```

`resolve` 会将物种学名作为 `find_designations` 的 `species` 参数调用上游，不传 `place`，即查询上游已收录名录中该物种的状态。返回的 `data` 为上游结果对象；若上游直接返回数组，则包装为 `{ "designations": [...] }`。

错误处理：

- 地址格式或编码无效：`OBJECT_INVALID_REF`
- 上游返回拒绝、错误、空列表或空结果：`OBJECT_NOT_FOUND`
- 上游 MCP 调用失败：`OBJECT_UPSTREAM_ERROR`
- 上游返回内容无法解析或结构无效：`OBJECT_BAD_RESPONSE`

适配器仅执行只读查询，不调用写操作。

## 部署

将 `gateway.yaml` 合并到网关配置中。它通过远端 MCP 传输直接连接 `https://passage-data.com/mcp`，并将原生工具 `find_designations` 单独绑定为适配器专用实例 `passage_data_find_designations`。无需本地进程或 npm 包。

## 凭据要求

不需要凭据。上游公开文档标明 MCP 端点无需 key 或登录。`gateway.yaml` 中未配置任何认证头或密钥。

上游文档说明免费预览期间有速率限制（约每 10 秒 30 次请求，超限返回 HTTP 429 与 `Retry-After`）。

## 未实测说明

本适配器依据提供的上游文档与示例编写，编写环境未对 `https://passage-data.com/mcp` 进行实际联网调用，因此 `find_designations` 的最终响应字段、拒绝结构及速率限制行为未实测。实现已按 MCP 通用结果格式优先读取 `structuredContent`，缺失时解析文本内容中的 JSON，并对常见拒绝标记和空结果做保守处理。若上游实际响应结构与文档存在差异，应以实测结果调整解析逻辑。

本适配器不提供全文搜索或按地区筛选；这些能力未被声明，以免假设上游接口细节。
