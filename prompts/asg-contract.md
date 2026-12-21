# ASG 0.6.2 最小契约

manifest 示例（将 demo 替换成任务 adapterId，按需增加对象；每种 type 只能声明一次）：
{"id":"demo","name":"样例","api_version":2,"version":"0.1.0","entry":"index.mjs","provides":[],"services":["mcp"],"objects":[{"type":"item","description":"业务数据","ref_syntax":"demo@item=<id>","examples":["demo@item=123"],"schema":{"type":"object"}}]}

仅声明对象时 provides 为空数组。每种类型必须有真实可用格式的 examples，地址由插件自定义，禁止 web/file 命名空间。网关按首个 @ 分发，补 ref。比如：
```js
export async function resolve(address, {signal,version},ctx) {
  const match=/^item=(\d+)$/.exec(address);
  if(!match) throw Object.assign(new Error('未知地址'),{code:'OBJECT_INVALID_REF'});
  const r=await ctx.mcp.call('demo_item',{id:Number(match[1])});
  if(r.isError) throw new Error('读取失败');
  const data=r.structuredContent ?? JSON.parse(r.content[0].text);
  return {type:'item',data};
}
```
按上游真实响应解析和验证，失败抛错，可带 code 如 OBJECT_NOT_FOUND、OBJECT_AUTH_REQUIRED。对象可返回顶层 links:{关系名:{ref,text?,version?}}。type 为 collection 时 data.items 是引用记录数组，翻页 links.next/prev；无独立地址的行内嵌在专用对象的 data 中。不要生成不可解析的引用。

每个对象的 examples 必须能直接读到该 type。一个业务能力可以用多个私有工具：例如按应用名读部署状态，只有上游必须使用内部 ID 时才先精确定位应用，再读部署状态。找不到唯一目标就停止，不把近似匹配的第一项当成指定应用。日志是另一个对象，只给 links.log，不能顺便读日志。示例仅解释职责，工具名、参数和返回值必须以上游证据为准。

gateway.yaml 示例（使用独特键名，仅小写字母数字下划线开头字母；每个原生工具单独绑定一个实例，全部放入对应 mcp_sources；必须填真实启动方式，已提供固定 npm package 时 command 为 npx，args 为 ["-y","包名@版本"] 或 ["-y","-p","包名@版本","实际命令"]，可用 stdio env；远端用 {type: http, url: "https://...", headers: {Authorization: "env:KEY"}}。密钥只能用 env:NAME 占位，不要 YAML 锚点）：
```yaml
search:
  sources:
    demo_item:
      type: mcp
      adapter_only: true
      tool: get_item
      transport: {type: stdio, command: npx, args: ['-y','example@1.0.0']}
      timeout_ms: 30000
extensions:
  demo:
    mcp_sources: [demo_item]
```

仅确实能搜索时增加 provides:["search"] 和 search_engines:[{id:"gateway.search:demo",name:"名称",description:"说明"}]，入口增加：
```js
export const engine={id:'gateway.search:demo',group:'gateway.search',name:'demo',displayName:'名称',
 capabilities:()=>[{category:'general',requiresQuery:true,examples:['有意义的样例查询']}],
 runtime:{kind:'search',async search(query,options,ctx){
   // options.recallLimit 为召回数，options.signal 取消。实际读取上游，返回单行 text，避免换行拆成多个候选。
   return {ok:true,latencyMs:1,results:[{ref:'demo@item=123',text:'实际标题和内容'}]};
 }}};
```
搜索运行时身份约束（必须逐字满足，不能用别名冒充）：`engine.group` 只能为 `gateway.search`（本场景）；`engine.id` 必须严格等于 `` `${engine.group}:${engine.name}` ``，即固定为 `gateway.search:<engine.name>`；`engine.name` 是冒号后的精确名称（不能包含冒号、空格或换行），不能写成 `gateway.search:<adapterId>` 却在 `engine.name` 放另一个短名。若任务 adapterId 是 `my-adapter`，可以取 `name:"my-adapter", id:"gateway.search:my-adapter"`，也可以取 `name:"my", id:"gateway.search:my"`，但 `id` 与 `name` 必须始终一致。声明了 `manifest.search_engines` 时，其中 `id` 必须与导出的 `engine.id` 相同。错误示例（会被网关加载器拒绝）：`{id:"gateway.search:my-adapter", group:"gateway.search", name:"my"}`。私有 `gateway.yaml` 的 `extensions` 键也必须严格为 manifest 的 `adapterId`（不能把连字符改成下划线），并包含非空、无重复且属于 `search.sources` 的 `mcp_sources`。

真实实现处理错误并返回 {ok:false,latencyMs,error:{kind:'api',message:'失败原因'}}。仅提供搜索也要交付 V2 manifest 和 index.mjs；上游来源仍使用私有 adapter_only 绑定。
