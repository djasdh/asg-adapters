// Botpolis 适配器入口。
// 现有材料只提供了远端工具名称，没有工具输入 Schema、响应 Schema、
// 对象 ID 格式或真实示例，因此不能可靠声明可寻址业务对象。
export async function resolve(address) {
  const error = new Error(`Botpolis 适配器未声明可解析对象，无法解析地址：${address}`);
  error.code = 'OBJECT_INVALID_REF';
  throw error;
}
