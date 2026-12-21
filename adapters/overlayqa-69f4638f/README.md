# OverlayQA 单源适配器

## 上游

- 服务：OverlayQA，MCP 注册名 `com.overlayqa/mcp`，版本 `0.8.2`。
- 远端地址：`https://api.overlayqa.com/mcp`，使用 Streamable HTTP 与 OAuth 连接。
- 本地客户端包：`@overlayqa/mcp@0.8.2`，可执行文件为 `overlayqa-mcp`，要求 Node.js 18 及以上。
- 仓库：`https://github.com/OverlayQA/mcp`。

## 对象与能力

本适配器只暴露能从现有材料确认的只读对象：

- `issue`：地址形如 `overlayqa-69f4638f@issue=OQ-12`，调用上游 `get_issue`。编号可以是问题 UUID，也可以是 `OQ-12` 这类显示编号。冷启动读取已知编号不依赖先执行搜索或列表工具。
- `review`：地址形如 `overlayqa-69f4638f@review=<jobId>`，调用上游 `get_review_result`。`jobId` 必须是启动审查时返回的 UUID；本适配器不创建审查，也不消耗扫描额度。

材料中没有给出 `answer`、`file`、`shipment` 的可用读取工具及参数，因此没有为这三类声明空壳对象。上游工具也没有提供可确认的关键词搜索语义，所以未启用搜索能力。关联关系没有可靠字段可映射，因此不生成 `links`。

## 网关与部署

`gateway.yaml` 为 `get_issue` 和 `get_review_result` 分别绑定独立的 stdio MCP 实例，启动命令为：

```text
npx -y @overlayqa/mcp@0.8.2
```

运行环境需要 Node.js 18 或更高版本、能够访问 npm 仓库和 OverlayQA API，并建议为运行用户提供可写的持久化家目录。每个源绑定 30 秒超时。没有配置任何写工具或扫描工具。

## 凭据要求

上游需要 OverlayQA 账号授权，未发现无凭据即可读取的业务对象。使用 stdio 客户端时：

- 首次运行由客户端打开浏览器，供用户选择工作区并授权；访问令牌短期有效，刷新凭据最长保留 30 天。
- 凭据默认缓存在 `~/.overlayqa/auth.json`，该文件是运行凭据，不应提交到仓库。
- 无浏览器的网关主机无法完成首次交互授权。可先在可交互环境完成授权，再将缓存文件所在目录以只读或持久化方式提供给网关进程；也可以改用支持 OAuth 的客户端连接远端地址。不要将令牌写入 `gateway.yaml` 或本说明。
- OverlayQA 的扫描、验证和问题创建受账号权限及套餐额度约束。本适配器只读取既有问题与审查任务。

## 未实测情况

本适配器尚未连接真实 OverlayQA 服务进行联调。对象字段、错误码映射及冷启动读取均依据所给 README、工具注册入口和 Schema 节选实现；`get_issue` 的响应外层包装和错误文本格式可能随上游版本变化。实际部署前应使用一个真实问题编号和一个真实审查任务 UUID 验证。示例 UUID 仅展示地址格式，不代表现存审查任务。
