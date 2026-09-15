import { notifyBalanceChanged } from '@/app/api/balanceSignal'
import type { ChargeAdapter } from '@/features/point-charge/adapters/chargeAdapterPort'
import { HttpChargeAdapter } from '@/features/point-charge/adapters/httpChargeAdapter'
import { MockChargeAdapter } from '@/features/point-charge/adapters/mockChargeAdapter'

// 기본값을 두지 않는다. 오타가 조용히 목업으로 떨어지면 "백엔드를 붙였는데 가짜 데이터가
// 나오는" 상황을 한나절 헤맨다. 던지면 첫 실행에서 알아채고 한 줄 고치면 끝난다.
const adapterName: unknown = import.meta.env.VITE_POINT_CHARGE_ADAPTER

if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(
    `VITE_POINT_CHARGE_ADAPTER 값이 올바르지 않습니다: "${String(adapterName)}". ` +
      'mock 또는 http 여야 합니다. (fe/.env.example 을 참고해 fe/.env 에 키를 추가해 주세요.)',
  )
}

const base: ChargeAdapter =
  adapterName === 'http' ? new HttpChargeAdapter() : new MockChargeAdapter()

/*
  충전이 성공하면 헤더 잔액을 갱신시킨다 (S15P21A503-604). 어댑터가 보내는 이유와 빠뜨렸을
  때의 대가는 `app/api/balanceSignal.ts` 주석에 있다.

  나머지 메서드는 그대로 넘긴다. 포트를 한 번 더 적는 셈이지만, 이렇게 두면 포트에 메서드가
  늘 때 타입 검사가 여기를 가리켜 "새 동작이 잔액을 바꾸는가" 를 다시 묻게 한다.
*/
export const chargeAdapter: ChargeAdapter = {
  async charge(request) {
    const result = await base.charge(request)
    notifyBalanceChanged()
    return result
  },
  getCharge: (id, signal) => base.getCharge(id, signal),
  getPointTransactions: (userId, query, signal) => base.getPointTransactions(userId, query, signal),
}
