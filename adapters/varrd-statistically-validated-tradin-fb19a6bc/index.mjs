// VARRD 上游材料只给出了远端地址、工具名 varrd_ai / upload_trading_data
// 以及“研究按模型用量计费”的说明，没有给出任何工具的输入输出 Schema，
// 也没有给出可按 ID 读取的边、行情或标的对象接口。
// 为避免猜测上游参数或伪造引用，本适配器不声明任何对象，也不提供搜索入口。

export async function resolve(_address, _options, _ctx) {
  throw Object.assign(new Error('VARRD 上游未提供可查证的可寻址对象接口'), {
    code: 'OBJECT_INVALID_REF',
  });
}
