# korean-law-622fa7f9

韩国法令类上游 MCP 的 ASG 单源适配器。只暴露业务原子能力：搜索行政规则候选、按已知行政规则编号读取正文。

## 业务对象

### `admin_rule`（行政机关规则）

- 引用格式：`korean-law-622fa7f9@admin_rule=<행정규칙일련번호>`
- 示例：`korean-law-622fa7f9@admin_rule=2100000271110`
- 业务输入：已知的 `행정규칙일련번호`（10~20 位数字）。调用者无需先执行搜索。
- 业务输出：`{ type, data: { id, name?, text } }`。`id` 为上游 일련번호，`text` 为上游返回的行政规则元数据与正文；若正文首行有 `행정규칙명`，同时提取为 `name`。
- 上游工具：`get_admin_rule`，参数仅 `{ id }`，读取专家正文。上游的 `jo`、`chapter`、`keyword`、`page` 等分段参数不暴露，避免把上游内部读取方式逐个搬成业务能力。
- 错误映射：
  - 无数据或上游明确未找到：`OBJECT_NOT_FOUND`
  - 上游要求认证或拒绝认证：`OBJECT_AUTH_REQUIRED`
  - 其他上游读取失败：`OBJECT_UPSTREAM_ERROR`
  - 地址格式非法：`OBJECT_INVALID_REF`

## 搜索能力

- 引擎 ID：`gateway.search:korean-law-622fa7f9`
- 引擎名称：`korean-law-622fa7f9`
- 业务输入：`query`（必填，行政规则名称关键词）；`options.recallLimit` 控制返回上限，内部限制为 1~20，默认 10。
- 上游工具：`search_admin_rule`，参数为 `{ query, display }`。
- 返回：单行候选，每条包含 `ref` 与 `text`。`ref` 可直接交给 `resolve` 冷启动读取；`text` 包含规则名、일련번호、발령일、구분、소관부처等可见信息，所有空白压成一行。
- 中间转换：只解析 `search_admin_rule` 返回文本中的编号条目及 `행정규칙일련번호`，并据此拼出可解析的 `admin_rule` 引用。没有把上游逐条工具原样暴露。
- 错误返回：`{ ok: false, latencyMs, error: { kind: 'api', message } }`。
- 空结果：上游无命中时返回 `ok: true` 与空 `results`，不伪造对象。

## 部署

1. 将本扩展目录放入网关可加载的位置，保持 `asg-extension.json`、`index.mjs`、`gateway.yaml` 同目录。
2. 网关按 `gateway.yaml` 加载两个私有 MCP 源，均为远端 Streamable HTTP：
   - 搜索源绑定 `search_admin_rule`
   - 读取源绑定 `get_admin_rule`
   - 地址均为 `https://mcp.gomdori.app/law`
3. 运行时只通过 `ctx.mcp.call` 只读访问上游，不写文件、不调用写工具、不依赖会话历史。

## 凭据要求

- 默认可无凭据访问上游共享服务，但共享密钥有速率限制。
- 如需使用自己的법제처 Open API密钥，可在网关侧为两个 MCP 源添加请求头 `apikey: "env:KOREAN_LAW_APIKEY"`，并在部署环境设置 `KOREAN_LAW_APIKEY`。本文件与 `gateway.yaml` 不包含任何实际密钥。
- 未设置可选密钥时，不应把共享限流当作数据不存在。

## 未实测说明

本实现依据所给上游源码节选与响应夹具编写，未在当前环境实际联网调用 `https://mcp.gomdori.app/law`。示例编号 `2100000271110` 来自所给上游测试夹具；上线前应使用真实网关环境验证搜索、读取、无结果、限流及上游错误映射。
