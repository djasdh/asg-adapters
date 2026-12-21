# 好地球气候服务适配器

## 上游

- 服务名称：Good Earth（`goodearth-mcp`）
- 上游说明：面向花园和小型农场的区域气候分析（霜冻、热量、土壤、种植等）。
- 协议：MCP，Streamable HTTP。
- 地址：`https://goodearth-mcp.fastmcp.app/mcp`
- 仓库：`https://github.com/lonniev/goodearth-mcp`
- 固定修订：`4e679fc15238b06eb7b797080b3ca921aa8e201b`
- 上游版本：`0.6.10`

## 已实现对象

### `good-earth-da53da55@service=status`

调用上游工具 `goodearth_service_status`，读取服务状态。

公开文档明确说明 `goodearth_service_status` 是无需 Nostr 证明即可调用的免费工具，因此该对象可作为无凭据的冷启动示例。

返回内容来自上游的实际响应：

- 优先使用 `structuredContent`；
- 否则解析文本内容中的 JSON；
- 如果上游只返回纯文本，则将其放入 `{ "status": "..." }`，不额外推断业务字段。

## 地址与调用

- 对象地址固定为 `good-earth-da53da55@service=status`。
- 适配器只调用 `goodearth_service_status`，不调用任何写工具。
- 上游调用失败或返回 `isError` 时，适配器会抛出错误。

## 部署与网关

`gateway.yaml` 通过远端 MCP HTTP 传输绑定 `goodearth_service_status`，并启用 `adapter_only: true`，因此不直接作为搜索源暴露。无需设置环境变量或配置密钥。

## 凭据要求

- `goodearth_service_status`：无账号、无 API Key、无需 Nostr 证明。
- 上游其他气候和区块工具：根据公开说明，需要先完成 Nostr `npub` 证明，并可能涉及付费点数或 Lightning 支付。本适配器未实现这些能力。

## 未实现说明（基于现有证据）

本次材料只给出了工具名称和处理流程概述，没有提供气候分析工具的实际 Schema、参数格式或响应示例，也没有给出可用于冷启动的气候对象 ID。因此本适配器没有声明 `climate` 对象，也没有猜测其他工具名称、参数、ID 或返回结构。

同样，当前没有可验证的搜索接口，所以未启用 `provides: ["search"]`。

## 未实测情况

本次交付未在真实网络环境中调用上游 MCP，因此以下内容尚未实测：

- `goodearth_service_status` 的实际响应结构和字段；
- 远端 Streamable HTTP 在目标网关环境中的兼容性；
- 上游服务状态和可用性。

部署后应先解析 `good-earth-da53da55@service=status`，确认返回结果，再决定是否基于新增的上游 Schema 扩展气候对象或搜索能力。
