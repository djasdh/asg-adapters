# Mapbox 地理空间适配器

适配器身份：`io-github-mapbox-d8de52e9`。`mapbox`、`github` 是上游注册表中的平台标签，不是本适配器的身份。

## 上游

- 仓库：<https://github.com/mapbox/mcp-server>
- 固定版本：`@mapbox/mcp-server@0.20.0`
- 托管 MCP 地址：<https://mcp.mapbox.com/mcp>（需要 Mapbox access token）
- 仓库修订：`3b61ab84952170c503ec70978484d84eac0a1b5d`
- 上游定位：Mapbox 地理空间智能 MCP，提供地理编码、POI 搜索、路线、等时圈等能力。

## 对象与能力

- `place`：由经纬度定位的地点或地址。
  - 引用格式：`io-github-mapbox-d8de52e9@place=<经度>,<纬度>`
  - 示例：`io-github-mapbox-d8de52e9@place=-74.0445,40.6892`
  - 读取时调用 `reverse_geocode_tool`，返回该坐标处的逆地理编码 feature。
- `route`：两点之间的路线方案。
  - 引用格式：`io-github-mapbox-d8de52e9@route=<profile>/<起点经度>,<起点纬度>;<终点经度>,<终点纬度>`
  - 可用 `profile`：`driving-traffic`、`driving`、`walking`、`cycling`
  - 示例：`io-github-mapbox-d8de52e9@route=driving/-74.0445,40.6892;-73.9855,40.7580`
  - 读取时调用 `get_directions_tool`，返回 `routes`、`waypoints`，并在 `links.origin`、`links.destination` 中关联可读取的 `place` 引用。
- 搜索：`gateway.search:io-github-mapbox-d8de52e9`，调用 `search_and_geocode_tool`，将结果转换为 `place` 引用。结果文本保持单行，适合直接作为搜索候选。

`place` 通过坐标冷启动读取，不依赖之前的搜索；`route` 由请求坐标和 profile 直接构造，也不依赖搜索或会话。未声明的 `api`、`reaction` 等候选对象没有足够可验证的独立业务数据和上游工具证据，因此未实现。

## 部署

`gateway.yaml` 使用本地 stdio 方式，通过 `npx -y @mapbox/mcp-server@0.20.0` 启动同一个上游 MCP，并分别绑定三个原生工具：`search_and_geocode_tool`、`reverse_geocode_tool`、`get_directions_tool`。每个原生工具各有一个独立的 `mcp_sources` 实例。

部署前需要：

1. 网关宿主机能够运行 `npx` 并访问 npm registry，首次启动会下载固定版本包。
2. 设置环境变量 `MAPBOX_ACCESS_TOKEN`，值为具有地理编码和路线权限的 Mapbox access token。
3. 确保网关能解析 `env:MAPBOX_ACCESS_TOKEN` 占位符，不要把真实令牌写入 YAML 或代码。

上游仓库声明 Node.js `>=22.15.0`；建议宿主机满足该版本。托管端点未在网关配置中启用，因为节选没有给出其鉴权头的确切格式。

## 凭据要求

三个上游工具都会访问 Mapbox 在线服务，必须提供 `MAPBOX_ACCESS_TOKEN`。本适配器没有无凭据即可成功读取的公开动态数据，也没有可用的无凭据示例；上述示例地址在配置有效令牌后才能读取。令牌无效、过期或权限不足时，适配器返回带 `OBJECT_AUTH_REQUIRED` 的错误；搜索入口返回 `ok: false`。

## 未实测说明

编写环境没有可用的 Mapbox access token，因此没有对真实上游进行端到端实测。上游工具名、参数名和响应包装形式依据 0.20.0 服务器公开能力与常见 Mapbox MCP 工具约定实现，并对 `reverse_geocode_tool`、`get_directions_tool`、`search_and_geocode_tool` 的常见参数写法做了有限回退；如果固定版本的 Schema 与预期不同，需要按实际工具清单调整绑定或参数转换。响应解析同时接受 `structuredContent` 和文本 JSON，并在缺少有效地点或路线数据时抛出对象错误，而不是返回空壳数据。
