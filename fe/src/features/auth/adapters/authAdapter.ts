import type { AuthAdapter } from '@/features/auth/adapters/authAdapterPort'
import { HttpAuthAdapter } from '@/features/auth/adapters/httpAuthAdapter'
import { MockAuthAdapter } from '@/features/auth/adapters/mockAuthAdapter'

// 기본값을 두지 않는다. 오타가 조용히 목업으로 떨어지면 "백엔드를 붙였는데 가짜 데이터가
// 나오는" 상황을 한나절 헤맨다. 던지면 첫 실행에서 알아채고 한 줄 고치면 끝난다.
//
// 인증은 특히 그렇다 — 이 키만 빠지면 다른 도메인은 실서버를 보는데 인증만 목업으로 돌아,
// 목업 계정(admin, ADMIN 역할)으로 로그인이 통과한다 (S15P21A503-506).
const adapterName: unknown = import.meta.env.VITE_AUTH_ADAPTER

if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(
    `VITE_AUTH_ADAPTER 값이 올바르지 않습니다: "${String(adapterName)}". ` +
      'mock 또는 http 여야 합니다. (fe/.env.example 을 참고해 fe/.env 에 키를 추가해 주세요.)',
  )
}

export const authAdapter: AuthAdapter =
  adapterName === 'http' ? new HttpAuthAdapter() : new MockAuthAdapter()
