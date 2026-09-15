import { notifyBalanceChanged } from '@/app/api/balanceSignal'
import type { BetsAdapter } from '@/features/bets/adapters/betsAdapterPort'
import { HttpBetsAdapter } from '@/features/bets/adapters/httpBetsAdapter'
import { MockBetsAdapter } from '@/features/bets/adapters/mockBetsAdapter'

// 기본값을 두지 않는다. 오타가 조용히 목업으로 떨어지면 "백엔드를 붙였는데 가짜 데이터가
// 나오는" 상황을 한나절 헤맨다. 던지면 첫 실행에서 알아채고 한 줄 고치면 끝난다.
const adapterName: unknown = import.meta.env.VITE_BETS_ADAPTER

if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(
    `VITE_BETS_ADAPTER 값이 올바르지 않습니다: "${String(adapterName)}". ` +
      'mock 또는 http 여야 합니다. (fe/.env.example 을 참고해 fe/.env 에 키를 추가해 주세요.)',
  )
}

const base: BetsAdapter = adapterName === 'http' ? new HttpBetsAdapter() : new MockBetsAdapter()

/*
  베팅 접수가 성공하면 헤더 잔액을 갱신시킨다 (S15P21A503-604). 어댑터가 보내는 이유와
  빠뜨렸을 때의 대가는 `app/api/balanceSignal.ts` 주석에 있다.

  ⚠️ 접수 시점에는 금액이 **묶일 뿐 줄지 않는다** (`betsAdapterPort.ts` ③).

  `getPayoutQuote` 와 `createIntent` 는 저장되는 것이 없어 보내지 않는다.
*/
export const betsAdapter: BetsAdapter = {
  getPayoutQuote: (query, signal) => base.getPayoutQuote(query, signal),
  createIntent: (request) => base.createIntent(request),
  async placeBet(request) {
    const receipt = await base.placeBet(request)
    notifyBalanceChanged()
    return receipt
  },
  getMyBets: (userId, query, signal) => base.getMyBets(userId, query, signal),
}
