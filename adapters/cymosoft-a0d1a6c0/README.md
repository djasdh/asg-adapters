# Cymosoft 单源适配器（cymosoft-a0d1a6c0）

## 能力范围

本适配器只提供一个业务对象 `profile`：按语言读取 Cymosoft JSC 的公司简介。

不提供搜索能力：节选材料未给出可验证的搜索工具或搜索参数；`profile` 属于单对象读取，也不适合包装成搜索。案例研究与日文文本工具不在本包范围内。

## 业务输入

地址格式：

- `cymosoft-a0d1a6c0@profile=ja`：读取日文简介
- `cymosoft-a0d1a6c0@profile=en`：读取英文简介

语言是必填业务参数，必须由调用者明确选择；适配器不会擅自选取首个语言版本。其他地址或语言值返回 `OBJECT_INVALID_REF`。

## 业务输出

成功时返回：

```js
{
  type: 'profile',
  data: { /* 上游返回的简介对象 */ }
}
```

`data` 优先取上游的 `structuredContent`；若没有，则尝试解析首个文本内容中的 JSON 对象；若文本不是 JSON 对象，则返回 `{ text: '上游文本' }`。上游返回空对象、无文本或调用失败时不会返回空壳对象。

可能的错误码：

- `OBJECT_INVALID_REF`：地址或语言格式不正确
- `OBJECT_AUTH_REQUIRED`：上游错误信息表明需要认证或授权
- `OBJECT_NOT_FOUND`：上游错误信息表明目标不存在
- `OBJECT_UPSTREAM_ERROR`：其他上游调用或响应解析失败

本对象当前没有关联对象，因此不返回 `links`，也不预取其他数据。

## 上游工具及中间转换

上游来源：`https://cymosoft.com/mcp`（Streamable HTTP，注册表版本 `1.0.0`）。

适配器调用私有上游工具 `get_profile`，参数为：

```json
{ "lang": "ja" }
```

其中 `lang` 直接来自地址中的 `en` 或 `ja`。调用通过 `ctx.mcp.call` 完成，第三个参数传入取消信号。适配器检查 `result.isError`，并根据错误文本映射为认证、未找到或一般上游错误；成功响应按上述规则提取对象。

任务节选只包含服务注册信息和描述，没有附上游工具清单及参数 Schema。因此 `get_profile` 工具名及 `lang` 参数名是按服务描述实现、需要在真实服务上核对的部分；若实际名称不同，只需同步修改 `index.mjs` 中的 `TOOL` 和参数映射，以及 `gateway.yaml` 中的 `tool`。

## 部署

将 `gateway.yaml` 中的 `search.sources.cymosoft_a0d1a6c0_profile` 与 `extensions.cymosoft-a0d1a6c0` 合并到网关配置。远端来源已填写为 HTTP 传输，不需要安装 npm 包或本地启动命令。

`extensions` 的键与 manifest 的 `adapterId` 完全一致；`mcp_sources` 引用了已声明的私有来源。

## 凭据要求

当前注册信息和配置均表明该 MCP 端点可公开访问，因此未配置任何认证头，也不包含实际凭据。如果上游在部署环境中改为需要认证，应在网关传输配置中增加仅引用环境变量的请求头（例如 `Authorization: "env:CYMOSOFT_MCP_TOKEN"`），不要把令牌写入源文件。需要认证时适配器会将上游认证错误映射为 `OBJECT_AUTH_REQUIRED`。

## 未实测情况

本包未对 `https://cymosoft.com/mcp` 发起真实网络调用，因为任务环境只提供了注册表节选。尚未实测的项目包括：

1. 上游实际工具名是否为 `get_profile`；
2. 该工具是否接受 `lang: "en" | "ja"`，以及参数名是否为 `lang`；
3. 成功响应的具体字段结构，以及它使用 `structuredContent` 还是文本 JSON；
4. 无凭据访问是否始终可用，以及上游错误文本是否与当前认证/未找到分类规则匹配。

因此部署前应使用 `cymosoft-a0d1a6c0@profile=ja` 与 `cymosoft-a0d1a6c0@profile=en` 各做一次真实读取，核对工具调用和返回对象。
