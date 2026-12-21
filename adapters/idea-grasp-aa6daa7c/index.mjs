// Idea Grasp 适配器。
// 现有材料只包含服务简介和 README 节选，没有列出上游工具的参数 Schema、
// 返回结构、资源 ID 格式或分页方式，因此无法可靠地解析地址、生成引用或读取对象。
// 为避免伪造引用和误解析响应，这里不启用任何对象或搜索能力。

export async function resolve(address, _options, _ctx) {
  const error = new Error(
    `Idea Grasp 适配器未启用任何可解析对象：无法处理地址 ${String(address)}。` +
    '需要补充上游工具的输入输出 Schema 后才能实现。'
  );
  error.code = 'OBJECT_INVALID_REF';
  throw error;
}
