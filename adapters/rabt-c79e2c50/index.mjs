const INVALID_REF = 'OBJECT_INVALID_REF';

export async function resolve(address, options, ctx) {
  throw Object.assign(
    new Error(`Rabt 适配器未声明可解析的业务对象：${String(address)}`),
    { code: INVALID_REF }
  );
}
