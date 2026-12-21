const UNBOUND = 'mappex-game-design-steam-research-df78d703 未声明可解析的业务对象';

export async function resolve(address) {
  throw Object.assign(new Error(`${UNBOUND}：${address}`), {
    code: 'OBJECT_INVALID_REF',
  });
}
