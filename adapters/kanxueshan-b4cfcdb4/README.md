# 看雪山（kanxueshan-b4cfcdb4）

## 上游
- 项目：`geoxing/kanxueshan-mcp`（看雪山 Kanxueshan）
- 类型：远程 MCP，Streamable HTTP
- 地址：`https://www.yilong.art/mcp`
- 依据：仓库 README、`mcp_server.py` 节选及服务元数据

## 能力与对象
- `peak`：通过上游 `forecast_peak` 读取指定山峰的日照金山预报，地址形如 `kanxueshan-b4cfcdb4@peak=贡嘎山`。
- 搜索：通过上游 `search_peak` 按名称或观景点关键词检索山峰，返回可直接访问的 `peak` 引用。
- 本次节选未提供 `query_peaks` 的完整响应格式，因此未映射坐标查周边能力。
- 注册表元数据中出现 `review`，但上游证据中没有评价类接口或数据，未伪造该对象。

## 部署
将 `asg-extension.json`、`index.mjs` 和 `gateway.yaml` 一并部署。网关为两个只读上游工具分别创建实例 `kanxueshan_search_peak` 和 `kanxueshan_forecast_peak`，并关联到扩展 `kanxueshan-b4cfcdb4`。

## 凭据
上游为公开托管端点，无需 API Key 或其他凭据。网关配置未包含任何密钥或 `env:` 占位符。

## 未实测说明
本实现仅依据给定文档和代码节选静态编写，未实际连接 `https://www.yilong.art/mcp` 验证网络可达性、工具返回或上游行为。适配器按上游当前文本格式解析搜索结果；若上游格式变更，搜索会返回错误而不是生成不可解析引用。
