const INVALID_REF = 'OBJECT_INVALID_REF';

function invalidRef(address) {
  return Object.assign(
    new Error(`无法解析地址 ${String(address)}：上游材料未提供该工具可验证的输入参数、返回字段或记录标识，因此未声明可寻址对象。`),
    { code: INVALID_REF },
  );
}

export async function resolve(address, _options, _ctx) {
  throw invalidRef(address);
}
