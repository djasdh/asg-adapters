# Multifate 紫微斗数与大六壬适配器

## 上游与能力

- 上游：`com.multifate/bazi-ziwei-chinese-astrology`，仓库 `sixlycos/multifate-open`，材料中的 MCP 工具为 `ziwei_chart`（紫微斗数命盘）和 `daliuren_chart`（大六壬式盘）。
- 地址：远程 Streamable HTTP MCP 端点 `https://multifate.com/mcp`。
- 两个工具只做确定性计算并返回 JSON 文本，不做命理解读。适配器只读，不调用任何写操作。
- 根目录说明还提到托管端有 `bazi_chart`，但任务材料没有给出它的参数 Schema 和响应证据，因此未实现。

## 对象与地址

网关把首个 `@` 之后的部分作为地址传给 `resolve`，本适配器提供两种独立对象：

- `ziwei_chart`：紫微斗数命盘。地址形如  
  `multifate-bazi-ziwei-zi-wei-dou-shu-55f55f49@ziwei_chart=date=1990-05-17&gender=female&time=08%3A30&asOf=2026-12-21`  
  支持上游文档列出的 `date`、`gender`、`calendar`、`leapMonth`、`hourBranch`、`time`、`timeZone`、`birthPlace`。`hourBranch` 与 `time` 二选一；`hourBranch` 可为地支、拼音或 `0` 到 `11`。`asOf` 在上游是可选项，本适配器要求写在地址中，使同一个引用始终对应同一份大限和流年四化结果。
- `daliuren_chart`：大六壬式盘。地址形如  
  `multifate-bazi-ziwei-zi-wei-dou-shu-55f55f49@daliuren_chart=dateTime=2026-02-18%2010%3A52&timeZone=America%2FNew_York`  
  `dateTime` 与 `instant` 二选一，可选 `timeZone`。

参数按 URL 查询串编码。若参数值本身含有 `+`、`&`、空格、冒号等字符，应先做 URL 编码。每次 `resolve` 都只根据地址中的参数直接调用一次上游工具，不依赖搜索、会话或之前的调用。

上游工具报错（例如不存在的日期）会转成带 `UPSTREAM_ERROR` 的错误，不会当作命盘对象返回。两个对象都是独立计算结果，适配器不添加业务链接，也不提供搜索能力。

## 部署

使用随附的 `gateway.yaml`：两个原生工具分别绑定为 `multifate_ziwei_chart` 和 `multifate_daliuren_chart`，均通过 HTTP 直连 `https://multifate.com/mcp`，无需 `npx` 或本地进程。

## 凭据要求

上游说明该远程端点免费、无状态、免鉴权，因此本适配器不需要 API Key、Cookie 或额外请求头，也没有配置任何实际凭据。

## 未实测情况

本适配器依据任务给出的注册信息、仓库 README、`package.json` 和部分工具定义编写，未在本次环境中联网调用远端 MCP，也未实际核对两个工具完整响应字段。实现只透传文档列出的参数和上游返回的 JSON 对象，不对命盘内容作二次解读或字段假设。若上游调整工具名、端点或参数约束，需要重新验证。
