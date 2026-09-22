import { useState } from 'react'

import { nftImageUrl } from '@/features/nft-cards'

/**
 * 카드 사진을 띄울 수 있는가, 그리고 실패하면 무엇을 하는가 (S15P21A503-858).
 *
 * 아바타(시상대 동그라미)와 선수 카드(목록·상세)가 **같은 판단**을 한다. 복제하면 아래
 * 두 함정을 한쪽에서만 고치는 사고가 난다.
 *
 * ## 🔴 실패를 `boolean` 으로 들면 남의 것에 묻는다
 *
 * `PodiumSeat` 은 `place={1|2|3}` 으로만 구분되고 **사용자로 keying 되지 않는다** (`key` 는
 * 바깥 `div` 에 `swapKey` 로 하나 있을 뿐이다). 순위가 바뀌면 같은 인스턴스가 다른 사람을
 * 그리므로, "실패했다" 는 깃발을 들고 있으면 **1위 이미지가 실패한 뒤 순위가 바뀌었을 때
 * 새 1위도 폴백으로 나온다.**
 *
 * 그래서 **실패한 CID 자체**를 기억하고 지금 CID 와 비교한다 — 사람이 바뀌면 CID 가 달라
 * 저절로 풀리고, `useEffect` 로 초기화할 필요도 없다.
 *
 * ## ⚠️ 이미지가 깨지는 일은 실제로 일어난다
 *
 * 공용 IPFS 게이트웨이는 우리 통제 밖이고 S15P21A503-704 가 `ipfs.io` 에서 **429 를 실측**
 * 했다. 100행이 전부 깨진 아이콘이 되면 폴백만 보이던 때보다 **나쁜 화면**이다.
 *
 * @param cardImageCid 발행 완료된 카드의 CID. `null` 이면 발행하지 않았다
 * @returns `src` 가 `null` 이면 폴백(닉네임 첫 글자)을 그린다
 */
export function useCardImage(cardImageCid: string | null): {
  src: string | null
  onError: () => void
} {
  const [failedCid, setFailedCid] = useState<string | null>(null)
  const usable = cardImageCid !== null && cardImageCid !== failedCid

  return {
    src: usable ? nftImageUrl(cardImageCid) : null,
    onError: () => setFailedCid(cardImageCid),
  }
}
