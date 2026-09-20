import { HttpNftMintsAdapter } from '@/features/nft-cards/adapters/httpNftMintsAdapter'
import { MockNftMintsAdapter } from '@/features/nft-cards/adapters/mockNftMintsAdapter'
import type { NftMintsAdapter } from '@/features/nft-cards/adapters/nftMintsAdapterPort'

// 기본값을 두지 않는다. 오타가 조용히 목업으로 떨어지면 "백엔드를 붙였는데 가짜 데이터가
// 나오는" 상황을 한나절 헤맨다. 던지면 첫 실행에서 알아채고 한 줄 고치면 끝난다.
const adapterName: unknown = import.meta.env.VITE_NFT_MINTS_ADAPTER

if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(
    `VITE_NFT_MINTS_ADAPTER 값이 올바르지 않습니다: "${String(adapterName)}". ` +
      'mock 또는 http 여야 합니다. (fe/.env.example 을 참고해 fe/.env 에 키를 추가해 주세요.)',
  )
}

/*
  잔액 신호(`notifyBalanceChanged`)를 보내지 않는다. **이 티켓의 두 호출은 마일리지를
  건드리지 않는다** — 차감은 결정 화면의 민팅에서 일어난다 (ADR-0016 §결정 1). 그때
  S15P21A503-767 이 이 파일에 신호를 더한다.
*/
export const nftMintsAdapter: NftMintsAdapter =
  adapterName === 'http' ? new HttpNftMintsAdapter() : new MockNftMintsAdapter()
