# 将一个 MCP 适配成 ASG 只读原子能力

在当前工作区直接交付，使用 task.json 的 adapterId、repo、revision、target 和工具绝对路径。upstream/ 已检出。用户仅安装 ASG 就能运行；凭据、私有数据和必须由用户提供的应用另列。只在当前任务目录找材料，必要时在其中克隆关联仓库。缺凭据记缺项，不搜索本机其他目录或账号。下文是完整工厂契约，不阅读工厂、网关实现、其他适配器或历史样例。简查上游 README、入口与依赖文件，按需追查具体实现。批量操作，限制日志，不打印整份源码和大响应。

工具：`node <tools.kit> '<JSON>'`，或将多条请求组成数组后 `node <tools.kit> @requests.json`，按顺序执行。探针加 `"save":"sample_1"` 将完整 `{value,calls,error?}` 存入 observations/previews/sample_1.json。以下文件均相对工作区。

文件写好就能用 `{"op":"lint"}` 预检已有内容，不下载或构建。一次修完全部 `issues`；`blocked` 是等待其他文件或上游规则，`unknown` 是证据缺口。检查报告保存为 `<op>.report.json`。不要在文件未变化时反复 lint。

## 1. 部署依赖图

阅读文档和相关仓库，核对运行链路。写 deployment.json `{"fullyRemote":true,"reason":"判断依据"}`。仅全部使用已托管 HTTP MCP 且不需要本地程序时为 true（需要凭据不改变判断），自托管、stdio、混合均为 false。不确定为 null 并列缺口。

写 dependency.dag.json，节点 kind 为 remote/local/build/asset/external，注明来源和版本、dependsOn，依赖先于被依赖方的使用者构建。远端只含 remote。否则至少一个 local，steps 按序执行。示例：
```json
{"nodes":[{"id":"deps","kind":"build","dependsOn":[],"steps":[{"op":"custom","cwd":"upstream","command":["npm","ci"]}]},{"id":"app","kind":"local","dependsOn":["deps"],"steps":[{"op":"node","entry":"upstream/src/index.ts"},{"op":"assemble","kind":"node","entry":"app.mjs"}]}]}
```
写完部署与依赖图就用 `{"op":"build"}`，自动检查、构建、冷启动并返回本地工具和参数。只改配置或复查已有运行包时用 `{"op":"runtime"}`，不重新构建。纯托管 HTTP 跳过本地构建。打包步骤均为 `{op,...}`，路径相对工作区：
- node: entry，esbuild 打成 runtime/app.mjs，另带依赖文件用 assets。python: entry（只复制这个入口文件）、可选 packages 数组或 requirements 文件，输出 runtime/launcher.py；用 ASG_PYTHON，缺 pip 时可用 custom 调用 `uv pip install --python "$ASG_PYTHON" --target runtime/python/site-packages ...`。包代码和元数据都须携带。
- go: cwd、entry；rust: manifest、binary；native: entry、sources 数组，默认输出 runtime/app。java: input、jar、name、mainClass。dotnet: project、rid、name。
- assets: from、to（如 runtime/app/data）；custom: command 字符串或数组、可选 cwd、env；可写特殊启动脚本，将本地 HTTP 桥接为 stdio。最后 assemble: kind 为 node/python/executable，entry **相对 runtime/**，可选 args 数组。运行时支持 ASG_RUNTIME_ROOT、ASG_RUNTIME_DATA、ASG_RUNTIME_NODE、ASG_RUNTIME_PYTHON。不依赖构建目录、容器、首次下载、全局缓存或包管理器。保留可重建的全部输入，工厂负责归档。

## 2. 真实观测与业务对象图

先黑盒实验，再写适配器。kit 本地探针默认使用构建的 runtime，远端加 `transport:{type:"http",url,headers}`，凭据仅写 env:NAME。inspect 列工具，invoke 传 tool 和 args；perturb 传 tool 和 inputs（实参数组），每次只变一个变量。检查返回身份、翻页、筛选、版本和关联选择。优先用 observe 批量生成真实证据与 business.dag.json 节点：
```json
{"op":"observe","tool":"read","source":"doc_read","node":{"id":"doc","kind":"object","type":"doc","dependsOn":[]},"cases":[{"ref":"demo@doc=1","args":{"id":"1"}},{"ref":"demo@doc=2","args":{"id":"2"}}],"markers":[{"from":"structuredContent.title","to":"data.title"}]}
```
至少两个不同实参。`from:content.0.text.$json.results.0.id` 表示解析文本 JSON 取首行 ID；to 必须与返回值完全相等（不要把标题映射到标题加摘要）。工具自动做直映字段扰动，受格式限制的字段可设 perturb:false。搜索用 kind:search、type 为候选对象类型、cases 用 query 替代 ref，to 如 results.0.text。只增补已生成的图节点，不要覆盖 observation、examples 和 evidence。禁止篡改工具观测、将错误页、模拟或空结果当作成功业务。

business.dag.json 为 `{"nodes":[{"id":"doc","kind":"object","type":"doc","ref":"demo@doc=1","dependsOn":[],"inputSources":{"id":{"kind":"user","description":"用户提供的文献号"}},"evidence":[]}]}`。逐节点记录 inputSources、上游工具、关联对象、证据缺口。来源 kind 为 user、internal（内部技术参数）或 node（另填 node:上游节点ID、path:输出字段路径，并把该 ID 列入 dependsOn）。dependsOn 只表达发现/数据依赖；实际 links 可回指。无法取得对照时保留 evidence:[] 和原因，不手写大量模拟实验。不因缺凭证、临时限流而删除只读能力。

用 `{"op":"contrast","node":"doc"}` 离线检查观测：pairs 是只变一个参数的样本对，coupled 是只与其他参数一起变化的参数，asserted 是断言字段。对决定对象身份、版本、语言、分页的参数补单变量对照，断言业务正文而非只验标题。不同实参返回相同内容时检查隐式报错或默认回退；替代实现与原服务、临时环境与交付默认环境的证据分开注明。

## 3. 交付 adapter/ 下的四个文件

所有 demo 换为 task.adapterId。展示名用正式业务名，不照抄 MCP 仓库名。让不知道平台的 AI 能以自然语言发现并理解调用方式：每个对象、搜索能力都有准确的中文 description（用途、必填参数含义及如何获得、结果和后续能力）、aliases 数组（如中英文业务别称、用户口语和同义词）、examples。每个能力独立描述，不用通用模板充数。

1. asg-extension.json 示例：
```json
{"api_version":2,"id":"demo","name":"文献库","description":"检索和读取文献","version":"0.1.0","entry":"index.mjs","services":["mcp"],"provides":[],"objects":[{"type":"doc","description":"根据搜索结果中的文献编号读取标题和全文","aliases":["论文全文","文章正文","document"],"ref_syntax":"demo@doc=<id>","examples":["demo@doc=1"],"schema":{"type":"object"}}]}
```
对象 type、关系、自定义数据键、来源键均为小写蛇形；原始上游字段原样保留。引用必须是 `adapterId@type=稳定身份`，多参数如 `demo@doc=42?lang=en&page=2`，禁止 `demo@doc?id=42`。ref_syntax 用 `<id>` 等简短参数名，可选参数用 `[&page=<page>]` 标示。动态值用 URL 编码；区分可选版本、轨道、语言等，不以序号充当身份。所有引用须能独立冷读，声明、图、代码一致。

2. gateway.yaml 可直接写 JSON：`{"search":{"sources":{"doc_read":{"type":"mcp","adapter_only":true,"tool":"read","transport":{"type":"stdio","runtime":"upstream"}}}},"extensions":{"demo":{"mcp_sources":["doc_read"]}}}`。远端用 HTTP transport。凭据 `env:NAME` 放在 `transport.env` 或 `transport.headers` 内。mcp_sources 列齐来源。

3. index.mjs：独立 ESM，导出 `async function resolve(address,{signal,version},ctx)`，address 是第一个 @ 之后原文。只通过 `await ctx.mcp.call('doc_read',{id},{signal})` 读上游，返回原始 MCP CallToolResult，检查 isError、structuredContent 或 content。返回 `{type,data,links?}`，失败抛带 code 的异常。完整保留业务数据；独立可读的关联对象给 `links:{关系:{ref}}`，集合 data.items 每项含 ref，翻页 links.next/prev。仅无独立阅读能力的行内嵌。必要技术步骤内部处理，禁止预取、代选首条、代选分集等下一步业务选择。

有搜索则 manifest 改为 `provides:["search"]` 并加 `search_engines:[{id:"gateway.search:demo",name:"文献搜索",description:"按题名检索文献"}]`。index.mjs 导出 `engine={id:'gateway.search:demo',group:'gateway.search',name:'demo',displayName:'文献搜索',capabilities:()=>[{category:'science',requiresQuery:true,description:'按题名查询论文，返回可读的文献编号与摘要',aliases:['文献检索','paper search'],examples:['数据库']}],runtime:{kind:'search',async search(query,options,ctx){ /* 实现 */ }}}`。类别按用途选 general/news/finance/images/videos/science/map/music/it/files/social_media/other。返回 `{ok:true,latencyMs,results:[{ref,text}]}`，失败 `{ok:false,latencyMs,error:{kind:'api',message}}`。搜索节点 sourceId 与 engine.id 一致。

集合成员的 ref 必须读回成员本身，相关对象放 links。对可独立读取的同构集合，在业务 DAG 的集合节点填 `"roundtrip":{"path":"items","identity":["id","version"]}`，换成成员与详情共有的完整稳定身份字段（相对 data，排除易变值）。严格验收会独立冷读，默认抽两项。可用 `{"op":"roundtrip","ref":"demo@list=all","identity":["id","version"]}` 复查反例。

4. README.md：简述业务、参数来源、部署凭据、实测和未验证条件。最后执行 `{"op":"lint"}`，确认 `status:passed`；搜索 `engine.id` 必须等于 `group + ':' + name`，展示名另填 displayName。保留证据。resolve 传 ref 或 search 传 query 可实调代表样本。正式归档、安装和重新构建由工厂统一执行，不重复调用 pipeline。完成后简短回复。
