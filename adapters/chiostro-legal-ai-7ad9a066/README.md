# Chiostro Legal AI 适配器

## 对象

- `answer`：向 Chiostro 提问后得到的回答载荷。地址为 `chiostro-legal-ai-7ad9a066@answer=<URL 编码的问题>`，例如 `chiostro-legal-ai-7ad9a066@answer=termine%20di%20prescrizione`。
- `citation`：回答中的第 N 条引用。地址为 `chiostro-legal-ai-7ad9a066@citation=<URL 编码的问题>:<序号>`，序号从 1 开始。解析时会重新向 Chiostro 提交同一问题，因此不依赖之前的会话；只有回答中包含来源列表时才能定位引用。回答对象也会为可识别的引用生成对应的 `links`。

适配器只读，仅绑定 `chiedi_a_chiostro`，不会修改数据。未绑定 `leggi_fonte`、合同效力检查、判决核查和期限计算工具；这些工具不作为独立对象暴露。

## 上游与部署

- 上游：Chiostro Legal AI，MCP Registry 标识 `legal.chiostro/connector`，仓库 `morettiteo-beep/chiostro-legal-connector`。
- 服务地址：`https://chiostro.legal/mcp`，Streamable HTTP。
- 部署：将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 放入 ASG 扩展目录；网关按 `chiostro-legal-ai-7ad9a066` 分发地址，并加载 `chiostro_legal_ai_7ad9a066_chiedi_a_chiostro` 源。
- 上游由 Chiostro 托管，无需安装本地 MCP 包。

## 凭据要求

需要可用的 Chiostro 账户（试用或订阅），以及支持添加远程连接器的 ASG 运行环境。上游使用登录授权；`gateway.yaml` 通过环境变量 `CHIOSTRO_AUTHORIZATION` 传入完整的 `Authorization` 头值，例如 `Bearer <访问令牌>`。也可由网关的远程 OAuth 能力注入访问令牌，但不得把实际令牌写入配置文件。缺少、过期或无效的授权会表现为上游错误，并尽量映射为 `OBJECT_AUTH_REQUIRED`。

## 未实测与兼容性说明

- 本适配器尚未使用真实 Chiostro 账户实测。
- 所给材料包含服务清单和工具说明，但未附工具输入、输出 JSON Schema。因此实现按工具说明提交 `domanda` 参数，并对回答中的引用数组使用常见键名及有限深度查找做兼容处理。
- 如果上游实际参数名、返回结构或授权方式不同，需要按真实 Schema 调整；尤其当上游只返回纯文本而没有结构化来源列表时，`citation` 地址将无法解析，适配器会返回 `OBJECT_NOT_FOUND`，不会伪造引用。
- 未实现 `provides: ["search"]` 和搜索入口：材料未给出 `cerca_nel_corpus` 的完整输入输出契约，不能据此可靠映射为搜索能力。
