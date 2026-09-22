import { notifyBalanceChanged } from '@/app/api/balanceSignal'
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

const base: NftMintsAdapter =
  adapterName === 'http' ? new HttpNftMintsAdapter() : new MockNftMintsAdapter()

/*
  🔴 **`mint` 만 잔액 신호를 보낸다** (S15P21A503-767). 마일리지가 실제로 빠지는 지점이
  거기 하나다 — 업로드·서명 제출·폐기는 잔액을 건드리지 않는다. 신호를 보내는 이유와
  빠뜨렸을 때의 대가는 `app/api/balanceSignal.ts` 주석에 있다.

  ⚠️ **실패하면 보내지 않는다.** 422(마일리지 부족)로 막힌 경우 차감도 핀도 남지 않는데
  헤더 잔액만 다시 읽으면 사용자는 "뭔가 빠졌나" 하고 숫자를 대조하게 된다.

  ⚠️ 서명을 끝내 내지 않아 10분 뒤 환불되는 경우는 여기서 알 수 없다. 그 시점에 화면이
  떠 있다는 보장이 없어, 헤더 잔액은 다음 조회에서 맞춰진다.
*/
export const nftMintsAdapter: NftMintsAdapter = {
  getStatus: (userId, signal) => base.getStatus(userId, signal),
  uploadPhoto: (userId, file, gender) => base.uploadPhoto(userId, file, gender),
  getGeneratedImage: (userId, mintId, signal) => base.getGeneratedImage(userId, mintId, signal),
  async mint(userId, mintId) {
    const result = await base.mint(userId, mintId)
    notifyBalanceChanged()
    return result
  },
  submitSignature: (userId, mintId, request) => base.submitSignature(userId, mintId, request),
  discard: (userId, mintId) => base.discard(userId, mintId),
}
