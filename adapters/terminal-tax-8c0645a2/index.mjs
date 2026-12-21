/*
 * Terminal Tax 文档中只有会话创建、依赖会话句柄的报文 Schema 查询，
 * 以及提交报文并生成签署页的工具。没有可在只读且不依赖上游会话的
 * 前提下冷启动读取的独立业务对象，因此不暴露对象或搜索能力。
 */
export async function resolve() {
  throw Object.assign(new Error('Terminal Tax 没有可只读访问的对象地址'), {
    code: 'OBJECT_INVALID_REF',
  });
}
