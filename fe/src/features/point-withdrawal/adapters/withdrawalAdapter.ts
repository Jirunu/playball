import { notifyBalanceChanged } from '@/app/api/balanceSignal'
import { HttpWithdrawalAdapter } from '@/features/point-withdrawal/adapters/httpWithdrawalAdapter'
import { MockWithdrawalAdapter } from '@/features/point-withdrawal/adapters/mockWithdrawalAdapter'
import type { WithdrawalAdapter } from '@/features/point-withdrawal/adapters/withdrawalAdapterPort'

// 기본값을 두지 않는다. 오타가 조용히 목업으로 떨어지면 "백엔드를 붙였는데 가짜 데이터가
// 나오는" 상황을 한나절 헤맨다. 던지면 첫 실행에서 알아채고 한 줄 고치면 끝난다.
const adapterName: unknown = import.meta.env.VITE_POINT_WITHDRAWAL_ADAPTER

if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(
    `VITE_POINT_WITHDRAWAL_ADAPTER 값이 올바르지 않습니다: "${String(adapterName)}". ` +
      'mock 또는 http 여야 합니다. (fe/.env.example 을 참고해 fe/.env 에 키를 추가해 주세요.)',
  )
}

const base: WithdrawalAdapter =
  adapterName === 'http' ? new HttpWithdrawalAdapter() : new MockWithdrawalAdapter()

/*
  인출 접수가 성공하면 헤더 잔액을 갱신시킨다 (S15P21A503-604). 어댑터가 보내는 이유와
  빠뜨렸을 때의 대가는 `app/api/balanceSignal.ts` 주석에 있다.

  ⚠️ 접수 시점에는 금액이 **묶일 뿐 줄지 않는다** — 실제 차감은 소각 확정이다
  (`withdrawalAdapterPort.ts` ③). 그래도 예약분이 보이는 편이 영영 안 바뀌는 것보다 낫다.

  `createIntent` 는 서버에 저장되는 것이 없어 보내지 않는다.
*/
export const withdrawalAdapter: WithdrawalAdapter = {
  createIntent: (request) => base.createIntent(request),
  async requestWithdrawal(request) {
    const receipt = await base.requestWithdrawal(request)
    notifyBalanceChanged()
    return receipt
  },
  getWithdrawal: (userId, id, signal) => base.getWithdrawal(userId, id, signal),
  getWithdrawals: (userId, query, signal) => base.getWithdrawals(userId, query, signal),
}
