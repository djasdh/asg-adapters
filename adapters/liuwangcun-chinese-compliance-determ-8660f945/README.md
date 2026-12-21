# 六旺村中国合规与确定性工具适配器

适配器 ID：`liuwangcun-chinese-compliance-determ-8660f945`。

## 上游与地址

- 上游项目：`mingyi-blog/liuwangcun-mcp`
- 上游 MCP 地址：`https://api.liuwangcun.com/mcp`
- 传输方式：Streamable HTTP
- 上游版本（材料所载）：`2.0.1`
- 材料所载仓库修订：`d04501493eb2530ed17d1a10776ed631cb262ec3`

## 已实现对象

仅实现材料中有明确输入和输出示例的 `gongshang-benefit` 工具，对外映射为 `api` 对象：

```text
liuwangcun-chinese-compliance-determ-8660f945@api=gongshang-benefit?level=9&monthlyWage=8000
```

- `level`：伤残等级，仅接受文档覆盖的 7 至 10 级。
- `monthlyWage`：月工资，必须为正数。
- 返回上游给出的一次性伤残补助金计发月数、金额、中文计算说明和法规依据。

该引用自带全部调用参数，可冷启动读取，不依赖搜索、会话或此前调用。其他工具因材料未给出可靠输入结构，未在本适配器中暴露。

## 部署

将 `gateway.yaml` 合并到 ASG 网关配置中即可。网关通过远端 HTTP 连接上游，无需安装 npm 包，也无需本地进程。每个原生工具单独绑定为 `liuwangcun_compliance_gongshang_benefit`。

## 凭据要求

上游文档声明无需认证，因此未配置任何请求头或密钥。若上游后续变更鉴权策略，需要按网关约定使用 `env:变量名` 注入凭据，不能写入明文。

## 搜索与写操作

本适配器不提供搜索能力，也不调用任何写操作。上游文档称其为确定性计算与文本检查工具集，但材料仅足以核验上述一个计算工具的接口。

## 未实测说明

本适配器依据任务提供的 README 与接口示例编写，未在真实网关中联调，也未实际调用上游验证。上线前应至少实测示例引用能否返回预期字段，并确认上游当前仍允许无凭据访问。
