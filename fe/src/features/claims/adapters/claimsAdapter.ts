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

export const claimsAdapter: ClaimsAdapter =
  adapterName === 'http' ? new HttpClaimsAdapter() : new MockClaimsAdapter()
