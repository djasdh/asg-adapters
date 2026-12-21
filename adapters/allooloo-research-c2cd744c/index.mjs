/**
 * Allooloo Research 适配器入口。
 *
 * 已知上游地址与工具名，但材料未提供任何工具的输入参数、
 * 返回结构、业务标识符或可验证的示例引用。因此不声明对象，
 * 不猜测地址格式，也不调用上游工具伪造数据。
 *
 * 后续取得真实 Schema 与响应样例后，再在此实现 resolve
 * 以及可选的搜索能力。
 */
export async function resolve() {
  throw Object.assign(
    new Error("尚未配置可验证的业务对象地址"),
    { code: "OBJECT_INVALID_REF" }
  );
}
