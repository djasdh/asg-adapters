// 当前材料只提供了上游工具名称和用途，没有提供任何工具的参数定义、
// 返回结构或可验证的对象标识，因此不声明可解析的业务对象。
export async function resolve(address) {
  const message = typeof address === "string" && address.length > 0
    ? "该来源尚未声明可核验的对象类型和地址格式"
    : "地址为空或不合法";
  throw Object.assign(new Error(message), { code: "OBJECT_INVALID_REF" });
}
