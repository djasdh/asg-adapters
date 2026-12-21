# Dockhold 适配器

适配器标识：`dockhold-c5361e22`。本适配器只读，用于查看 Dockhold 账号下的应用、当前部署状态和最近运行日志；不执行部署、重启或修改配置等写操作。

## 上游与地址

- 上游：Dockhold MCP，远端 Streamable HTTP 地址 `https://api.dockhold.eu/mcp`。
- npm 包：`dockhold@0.2.6`，命令 `dockhold mcp`。
- 接口依据：上游 README 列出的只读工具 `list_apps`、`get_app_status`、`get_app_logs`。适配器只绑定这三个工具。
- 未提供独立搜索接口，因此未声明搜索能力。

## 地址与对象

- `dockhold-c5361e22@projects`：当前账号的应用集合，返回指向各应用的引用。
- `dockhold-c5361e22@project=<应用名>`：单个应用。应用名会进行 URL 编码。
- `dockhold-c5361e22@deployment=<应用名>`：该应用的当前部署状态。
- `dockhold-c5361e22@log=<应用名>`：该应用的最近运行日志。

适配器先用 `list_apps` 把应用名解析为上游 `id`，再用该 id 调用单应用工具，因此已知应用名可直接冷启动读取，不依赖之前的列表调用或会话。对象之间通过 `links` 关联：应用指向部署状态和日志，部署状态和日志也分别指回应用及关联对象。

## 凭据与部署

1. 在 Dockhold 控制台的 API tokens 页面创建令牌，令牌形如 `dh_mcp_...`。
2. 设置环境变量 `DOCKHOLD_AUTHORIZATION`。网关会把该环境变量的值原样放进 `Authorization` 请求头，所以变量值必须是完整请求头内容，包括 `Bearer ` 前缀，例如 `Bearer dh_mcp_...`。不要只填令牌本身。
3. 应用 `gateway.yaml` 片段。三个原生工具各自绑定一个 `mcp` 实例，并全部列入扩展 `dockhold-c5361e22` 的 `mcp_sources`。

该适配器使用 API 令牌，不实现浏览器 OAuth。上游 README 所述“首次使用时在浏览器登录”的流程适用于本机 stdio 方式，不适用于这里的远端固定请求头方式。没有有效令牌时，上游会返回未授权错误，适配器会将其归类为 `OBJECT_AUTH_REQUIRED`。

## 未实测情况

没有提供 Dockhold 凭据，因此本适配器未连接真实账号验证，示例中的 `recipe-box` 来自上游 README 的演示应用名，并不代表某个真实账号一定存在该应用。

单应用工具按 `app_id` 字段传参；`list_apps` 结果按数组或 `apps`、`items`、`applications`、`projects` 字段识别，应用记录读取 `id`/`name`，并兼容 `app_id`、`appId` 和 `slug`/`app_name` 别名。这些细节来自对公开工具用途的合理映射，未获得上游完整输入输出 Schema 核对。若真实 Schema 使用不同字段名，相关调用会返回上游错误或 `UPSTREAM_INVALID_RESPONSE`，需要按实际 Schema 调整后再投入使用。
