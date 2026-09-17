import { notifyBalanceChanged } from '@/app/api/balanceSignal'
import type { ClaimsAdapter } from '@/features/claims/adapters/claimsAdapterPort'
import { HttpClaimsAdapter } from '@/features/claims/adapters/httpClaimsAdapter'
import { MockClaimsAdapter } from '@/features/claims/adapters/mockClaimsAdapter'

// 기본값을 두지 않는다. 오타가 조용히 목업으로 떨어지면 "백엔드를 붙였는데 가짜 데이터가
// 나오는" 상황을 한나절 헤맨다. 던지면 첫 실행에서 알아채고 한 줄 고치면 끝난다.
const adapterName: unknown = import.meta.env.VITE_CLAIMS_ADAPTER

if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(
    `VITE_CLAIMS_ADAPTER 값이 올바르지 않습니다: "${String(adapterName)}". ` +
      'mock 또는 http 여야 합니다. (fe/.env.example 을 참고해 fe/.env 에 키를 추가해 주세요.)',
  )
}

const base: ClaimsAdapter =
  adapterName === 'http' ? new HttpClaimsAdapter() : new MockClaimsAdapter()

/*
  수령 접수가 성공하면 헤더 잔액을 갱신시킨다 (S15P21A503-604). 어댑터가 보내는 이유와
  빠뜨렸을 때의 대가는 `app/api/balanceSignal.ts` 주석에 있다.

  ⚠️ 돌아오는 것은 **수령 완료가 아니라 접수증**이다 (`claimsAdapterPort.ts` ③). 지급
  확정은 나중이라 이 시점의 값이 최종이 아닐 수 있다.

  `createIntent` 는 서버에 저장되는 것이 없어 보내지 않는다.
*/
export const claimsAdapter: ClaimsAdapter = {
  createIntent: (request) => base.createIntent(request),
  async submitClaim(request) {
    const receipt = await base.submitClaim(request)
    notifyBalanceChanged()
    return receipt
  },
  getClaim: (userId, eventId, signal) => base.getClaim(userId, eventId, signal),
}
