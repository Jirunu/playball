import type { AuthAdapter } from '@/features/auth/adapters/authAdapterPort'
import { HttpAuthAdapter } from '@/features/auth/adapters/httpAuthAdapter'
import { MockAuthAdapter } from '@/features/auth/adapters/mockAuthAdapter'

const adapterName: string = import.meta.env.VITE_AUTH_ADAPTER ?? 'mock'

// 알 수 없는 값이면 던진다. 오타가 조용히 목업으로 떨어지면
// 백엔드를 붙였는데 가짜 데이터가 나오는 상황을 한나절 헤맨다.
if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(
    `VITE_AUTH_ADAPTER 값이 올바르지 않습니다: "${adapterName}". mock 또는 http 여야 합니다.`,
  )
}

export const authAdapter: AuthAdapter =
  adapterName === 'http' ? new HttpAuthAdapter() : new MockAuthAdapter()
