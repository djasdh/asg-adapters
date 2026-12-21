# Ask Yi 适配器（ask-yi-a63f7612）

本适配器对接上游 MCP 服务 **Ask Yi**（`app.askyi/ask-yi`，仓库 `manpoai/ask-yi-mcp`，所依据修订 `b65ad150c72f403608b892dc92a9ca36cbf36b0a`）。上游提供《The Ask Yi I Ching》六十四卦与爻辞的中英文内容，以及按六爻数值读取卦象的能力。

## 地址与部署

- 上游托管地址：`https://askyi.app/api/mcp`（Streamable HTTP）。
- `gateway.yaml` 将四个原生工具分别绑定为独立实例，全部通过上述 HTTP 地址访问。
- 上游也提供本地 npm 包 `ask-yi-mcp@1.0.0`，可用 `npx -y ask-yi-mcp@1.0.0` 经 stdio 运行；本适配器未采用该方式，避免与托管服务的版本差异混淆。
- 适配器只读，不调用任何写操作。

## 凭据要求

无需凭据。上游说明该服务免费、只读、无需账号；`gateway.yaml` 中没有任何认证头或密钥占位，也不需要配置环境变量。

## 对象

- `ask-yi-a63f7612@hexagram=<1-64>`：调用 `get_hexagram` 读取指定卦序的卦辞与爻辞。
- `ask-yi-a63f7612@reading=<六位爻值>`：调用 `read_lines` 读取用户自卜的卦象，六位取值均为 6、7、8 或 9，从下到上排列。相同爻值可重复冷启动读取。

`cast_hexagram` 的结果由随机起卦产生，无法凭固定地址复现同一次结果；`list_hexagrams` 的列表响应结构未在现有材料中给出，因此均未封装为对象。配置中仍分别保留其原生工具绑定，但对象解析不会调用它们。

## 响应处理

`resolve` 优先读取上游 MCP 的 `structuredContent`，缺失时回退解析文本内容中的 JSON，并校验结果是非数组对象。上游工具返回 `isError` 时抛出读取失败，不把错误响应当作对象数据。对象保留上游返回的字段，引用地址不包含任何上游内部标识转换。

## 未实测情况

- 本次仅依据公开仓库说明、工具定义与托管服务描述编写，未实际连接托管端点或运行 `npx` 包。
- `get_hexagram` 与 `read_lines` 的 `structuredContent` 具体字段未在所给材料中完整展示，因此适配器按对象整体透传，未对卦名、爻辞等具体字段作硬编码断言。
- 托管服务若变更响应协议或字段结构，需要在真实环境中复核。
- 上游的 `cast_hexagram` 为随机结果；`list_hexagrams` 未被封装，故不提供列表分页或搜索能力。
