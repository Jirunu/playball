import { useEffect, useState } from 'react'

import { onBalanceChanged } from '@/app/api/balanceSignal'
import { nftMintsAdapter } from '@/features/nft-cards/adapters/nftMintsAdapter'

/**
 * 이 사용자가 카드를 가졌는가. **헤더의 권유 말풍선 하나를 위한 훅이다.**
 *
 * `useMintStatus` 를 쓰지 않는 것은 그쪽이 **폴링·재시도·오류 상태**를 들고 있어서다.
 * 헤더는 그 중 아무것도 필요 없고 불리언 하나만 쓴다.
 *
 * ## 모르면 `null` 이다
 *
 * 조회 전과 실패를 `false`(=카드 없음)로 뭉개지 않는다. 뭉개면 **이미 발행한 사람에게
 * 매 페이지 로드마다 "만들어 보세요" 가 깜빡인다.** 권유는 확실할 때만 한다.
 *
 * ## 🔴 잔액 신호를 함께 듣는다
 *
 * `AppHeader` 는 SPA 에서 언마운트되지 않아 effect 가 앱 로드 때 한 번 돌고 끝이다. 그러면
 * 발행을 마친 뒤에도 권유가 남는다 — 방금 만든 사람에게 "만들어 보세요" 는 고장으로 읽힌다.
 *
 * 카드 상태가 "없음 → 있음" 으로 바뀌는 지점은 **`mint` 하나뿐**이고, 그 어댑터가
 * `notifyBalanceChanged()` 를 보낸다(마일리지가 거기서 빠진다). 그래서 그 신호를 타면
 * 새 채널을 만들지 않고 정확한 순간에 다시 읽는다. `HeaderAssets` 가 같은 신호를 같은
 * 이유로 듣는다 (S15P21A503-604).
 *
 * @param userId 조회 대상 (본인). 로그인한 자리에서만 부른다
 * @returns 카드가 있으면 `true`, 없으면 `false`, 아직 모르면 `null`
 */
export function useHasCard(userId: string): boolean | null {
  const [hasCard, setHasCard] = useState<boolean | null>(null)

  useEffect(() => {
    let inFlight: AbortController | null = null

    const load = () => {
      inFlight?.abort()
      const controller = new AbortController()
      inFlight = controller

      void nftMintsAdapter
        .getStatus(userId, controller.signal)
        .then((mint) => {
          if (controller.signal.aborted) return
          // 🔴 `MINTING` 도 "있음" 이다. 마일리지가 빠지고 이미지가 IPFS 에 올라간 뒤라
          //    그 사람에게 새로 만들라고 권할 수 없다.
          setHasCard(mint.status === 'MINTING' || mint.status === 'MINTED')
        })
        .catch(() => {
          // 모르는 채로 둔다 — 위 머리말 참고. 끊긴 요청도 여기로 온다.
        })
    }

    load()
    const offBalanceChanged = onBalanceChanged(load)

    return () => {
      offBalanceChanged()
      inFlight?.abort()
    }
  }, [userId])

  return hasCard
}
