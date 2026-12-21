# OpenBox 实时行情适配器

适配器 ID：`openbox-china-futures-options-a-shar-50d330ed`。

## 上游与地址

- 上游：OpenBox China Futures, Options & A-Shares MCP，仓库 `openboxskill/openbox-mcp`。
- 远端地址：`https://api.openboxskill.cn/mcp`，Streamable HTTP。
- 上游认证：请求头必须携带 `Authorization: Bearer obk_...` 个人令牌。
- 本适配器只绑定一个原生工具：`openbox_rt_quotes`，用于读取实时行情；不暴露搜索、写操作或其他工具。

## 对象与调用

对象类型为 `price`，引用格式：

```text
openbox-china-futures-options-a-shar-50d330ed@price=<标的代码>
```

实际示例：

```text
openbox-china-futures-options-a-shar-50d330ed@price=600519
openbox-china-futures-options-a-shar-50d330ed@price=000001
```

解析时去掉 `price=` 前缀，把剩余代码原样作为 `symbol` 传给上游 `openbox_rt_quotes`。代码格式、是否接受交易所后缀或合约简写由上游决定；本适配器不做代码转换，也不提供按名称检索。`resolve` 只依赖地址本身，可冷启动读取。返回对象为上游行情对象；上游报错、返回空内容或非 JSON 文本时抛出错误，并按认证、限流、未找到等情况映射错误码。

## 部署与凭据

将 `gateway.yaml` 中的 `search.sources.openbox_cn_rt_quotes_50d330ed` 和 `extensions.openbox-china-futures-options-a-shar-50d330ed` 合并进网关配置。该源是远端 MCP，无需本地安装命令。

部署前设置环境变量 `OPENBOX_AUTHORIZATION`，值必须是完整的授权请求头，例如：

```bash
export OPENBOX_AUTHORIZATION='Bearer <你的 obk_ 令牌>'
```

网关配置中只写 `env:OPENBOX_AUTHORIZATION` 占位，不写入实际令牌。令牌可在 OpenBox 网站登录后于“我的 → API 密钥”创建。

上游要求有效令牌并消耗账户积分，免费账户有每日额度，高频调用会触发限流。材料未将 `openbox_rt_quotes` 列入会员专属工具清单，但实际权限、积分和配额以账户状态及上游返回为准。

## 未实测情况

交付环境没有可用的 OpenBox 令牌，未做真实联调。已依据材料确认远端地址、认证方式、工具名及工具的行情用途；`openbox_rt_quotes` 的完整入参 Schema、示例代码的实际返回结果、返回字段结构以及代码规范化规则未在本次材料中实测确认。若上游拒绝 `symbol` 入参或要求特定代码格式，需要根据真实的 `tools/list` 结果调整实现。
