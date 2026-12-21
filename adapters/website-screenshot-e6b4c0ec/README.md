# Website Screenshot 单源适配器

## 上游与对象

- 上游：Apify 上的 `prometheus-maker/website-screenshot`（Website Screenshot API）。
- 上游 MCP 地址：`https://mcp.apify.com/?tools=prometheus-maker/website-screenshot`，使用 Streamable HTTP。
- 适配器 ID：`website-screenshot-e6b4c0ec`。
- 业务对象：`screenshot`，表示对指定网页执行一次截图后得到的结果。
- 地址格式：`website-screenshot-e6b4c0ec@screenshot=<base64url(URL)>`。
- 示例：`website-screenshot-e6b4c0ec@screenshot=aHR0cHM6Ly9leGFtcGxlLmNvbS8`，对应 `https://example.com/`。

示例不是假数据：它表示一个可解析的真实目标网页地址；解析时会实际调用上游。上游调用成功后，适配器返回上游生成的截图或 PDF 文件地址、原始结果；如果上游以 MCP 图像内容直接返回，则返回 MIME 类型与 Base64 数据。没有可用截图文件时会报错，不会返回空壳对象。

本适配器不提供搜索能力：上游材料只说明了按 URL 截图的能力，没有提供可验证的截图列表或关键词检索接口。

## 部署

1. 将 `gateway.yaml` 片段合并到网关配置，扩展键名为 `website-screenshot-e6b4c0ec`。
2. 原生工具按 Apify MCP 的 Actor 工具命名规则绑定为 `prometheus-maker--website-screenshot`，来源实例名为 `website_screenshot_actor`。
3. 设置环境变量 `APIFY_AUTHORIZATION`，其值必须是完整的请求头值：`Bearer <APIFY_TOKEN>`，包括 `Bearer ` 前缀和空格。
4. Apify 令牌可在 Apify Console 的 Integrations 页面获取。该工具按次计费，每次解析都会启动一次上游 Actor 运行，因此不保证免费或无限调用。
5. 超时设置为 180 秒，以容纳网页加载和截图耗时。

## 凭据条件

- 上游注册表明确要求 `Authorization` 请求头，且该字段被标记为必填、机密。
- 没有 Apify 令牌时，无法匿名读取该上游，也无法保证示例地址可以成功返回截图。
- 缺少或无效凭据时，适配器会返回 `OBJECT_AUTH_REQUIRED`。

## 调用与解析约定

- 解析地址时先对 `screenshot=` 后的值做 Base64URL 解码，得到 HTTP(S) 目标 URL。
- 调用上游工具时只传递文档示例体系中的 `urls: [目标 URL]`，其余截图选项使用上游默认值。
- 从 `structuredContent` 或文本内容中解析 JSON；原文不是 JSON 时保留为 `{ text }`。
- 递归收集结果中看起来属于截图、图片或 PDF 的 URL；字段名命中截图语义，或 URL 带图片/PDF 扩展名、占位查询参数时视为候选文件。
- 优先返回候选文件地址；上游直接返回图像内容时补充 `mimeType` 与 `contentBase64`。
- 上游错误、鉴权失败、无截图产物都会抛出错误，不把工具错误包装成截图对象。

## 未实测与注意事项

- 编写时没有可用的 Apify 凭据，因此未进行真实调用测试。
- 输入材料没有提供该上游完整工具清单、Actor 输入 Schema、输出 Schema 或实际响应样例；原生工具名与 `urls` 入参依据 Apify MCP 的命名方式和材料中的接口惯例编写，部署前应使用真实令牌核对一次工具名、入参字段及返回字段。
- 若 Apify 侧后续调整工具命名、输入字段或输出结构，需要同步调整 `gateway.yaml` 或 `index.mjs`。
- 上游返回的文件 URL 可能仍受 Apify 存储访问策略约束；适配器只透传上游给出的地址，不额外生成或伪造文件地址。
- 本适配器只读调用上游的截图工具，不调用任何上游写接口；但截图工具本身会创建一次运行并可能产生费用。
