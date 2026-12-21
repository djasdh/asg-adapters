# Packages（packages-01035bb5）

## 上游

- 注册表名称：`io.github.pollinations/packages`，标题为 Packages。
- 仓库：https://github.com/pollinations/pollinations
- MCP 地址：https://gen.pollinations.ai/mcp/packages
- 传输方式：Streamable HTTP；本适配器由网关直连该地址，通过 `ctx.mcp.call` 调用远端 MCP。
- 能力依据：注册表描述为“Package versions, known vulnerabilities and public Hugging Face models and Spaces.”

## 暴露的业务对象

- `package`：npm 包的版本与已知漏洞信息。
  - 引用格式：`packages-01035bb5@package=<npm包名>`
  - 示例：`packages-01035bb5@package=react`
  - 返回数据包含 `name`、`versions`、`vulnerabilities`。漏洞查询失败时保留版本数据，将 `vulnerabilities` 设为 `null`，并附带 `vulnerabilitiesError`；认证失败直接报错。
- `model`：公开的 Hugging Face 模型。
  - 引用格式：`packages-01035bb5@model=<owner/repo>`
  - 示例：`packages-01035bb5@model=openai-community/gpt2`
  - 返回上游给出的模型元数据。
- 搜索能力：`gateway.search:packages-01035bb5`，按关键词搜索公开 Hugging Face 模型，返回可再次读取的 `model` 引用。`recallLimit` 控制结果截断数量，默认 10，最大 50。

对象地址均以适配器 ID `packages-01035bb5` 开头，未使用 `web`、`file` 等命名空间，也没有把上游平台名称当作适配器身份。

## 部署与凭据

1. 将 `asg-extension.json`、`index.mjs`、`gateway.yaml`、`README.md` 放入 ASG 扩展目录，扩展 ID 为 `packages-01035bb5`。
2. 上游要求 `Authorization` 请求头。设置环境变量 `POLLINATIONS_AUTHORIZATION`，值为完整的 `Bearer <Pollinations API key>`；API key 从 https://enter.pollinations.ai/keys 获取。不要把密钥写入 YAML 或提交到仓库。
3. 重新加载网关扩展。`gateway.yaml` 中四个 MCP 源都直连同一个远端地址，不需要 `npx`、本地进程或额外依赖。
4. 确认 ASG 网关能够出站访问 `https://gen.pollinations.ai`。

## 只读与错误处理

适配器只调用读取类工具：包版本查询、包漏洞查询、Hugging Face 模型搜索、Hugging Face 模型读取，不调用任何写操作。认证失败映射为 `OBJECT_AUTH_REQUIRED`，上游明确的未找到映射为 `OBJECT_NOT_FOUND`，其余上游或参数错误映射为 `UPSTREAM_ERROR`。搜索失败时返回 `{ok:false, latencyMs, error:{kind:'api', message}}`。

## 未实测与待核对事项

- 本适配器未连接真实上游进行联调，也没有可用的真实 API key；因此所有示例均未执行验证。
- 材料节选没有提供 `tools/list`，也没有提供各工具的输入、输出 JSON Schema。`gateway.yaml` 中的 `get_package_versions`、`get_package_vulnerabilities`、`search_huggingface_models`、`get_huggingface_model` 是依据服务描述给出的工具绑定，接入前应以真实 `tools/list` 核对；如名称不同，只需修改 `gateway.yaml` 的 `tool` 字段，`index.mjs` 中的源别名无需变化。
- `index.mjs` 对常见参数名做了有限兼容，但若上游还要求其他必填参数，需要按实际 Schema 调整。
- 搜索结果的字段解析兼容数组以及 `results`、`models`、`items`、`data` 等常见包装；未验证上游返回的全部字段。分页未实现，只消费一次搜索结果并按 `recallLimit` 截断。
- 远端声明 `Authorization` 必填，因此不存在无需凭据即可读取的公开示例；Hugging Face 模型数据本身公开，但本适配器只能经由该需认证的 MCP 读取。
- 环境变量被假定为整值替换请求头，因此其值必须包含 `Bearer ` 前缀。
