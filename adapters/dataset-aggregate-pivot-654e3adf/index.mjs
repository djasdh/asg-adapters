// 该上游只提供基于当次传入行集的无状态计算，不保存 dataset、group 或 table，
// 因此没有可从固定 ref 冷启动读取的业务对象。
export async function resolve(address, _options, _ctx) {
  throw Object.assign(
    new Error(`无法解析地址 ${address}：上游不提供可独立寻址的持久化对象`),
    { code: 'OBJECT_INVALID_REF' },
  );
}
