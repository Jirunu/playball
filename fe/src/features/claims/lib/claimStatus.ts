/**
 * 수령 상태의 문구와 색 (S15P21A503-736).
 *
 * **두 곳이 그린다** — 내 참가 내역의 모서리 칩(`MyBetsPage`, S15P21A503-734)과 수령 화면의
 * 상태 칩(`ClaimPage`)이다.
 *
 * 🔴 **문구와 색은 여기 하나뿐이다.** 두 곳에 적어 두면 한쪽만 고쳐지는 날 같은 상태가
 * 화면마다 다른 이름·다른 색으로 나온다. 실제로 그 일이 있었다 — `-693` 이 수령을 큐 방식으로
 * 바꾸며 `ACCEPTED` 를 배지 맵에는 넣고 진입 맵에는 넣지 않아, **배지는 "수령 처리 중" 인데
 * 들어갈 버튼이 없는 카드**가 생겼다(`-734` 가 고쳤다). 맵이 갈라져 있으면 그 구조가 반복된다.
 *
 * 🔴 **`features/claims` 가 주인인 이유는 `ClaimStatus` 의 정의가 여기 있기 때문이다.**
 * `features/bets` 는 그 타입을 이 feature 에서 가져다 쓰는 쪽이다(`bets/model/types` 가
 * `@/features/claims` 를 import 한다) — 반대 방향으로 두면 `claims → bets` 순환이 된다.
 *
 * 컴포넌트 파일이 아니라 `lib/` 에 두는 이유는 Fast Refresh 다 — 컴포넌트 파일이 상수를 함께
 * 내보내면 저장할 때마다 화면이 통째로 새로 그려진다(`react/only-export-components`).
 *
 * 선례는 `features/betting-events/lib/eventStatus.ts` 다. **이벤트 상태**를 목록 뱃지와 상세
 * 칩이 나눠 쓰는 같은 구조이고, 그 파일이 같은 판단을 같은 이유로 적어 뒀다.
 */
import type { ClaimStatus } from '@/features/claims/model/types'

/**
 * ⚠️ **`ACCEPTED` 와 `CLAIMING` 은 같은 문구다.** 사용자에게 둘은 같은 뜻이다 — 큐에 있는지
 * 체인에 있는지는 알 필요가 없고 기다리라는 뜻은 같다. 서버가 나눈 이유는 큐이고(`-693`),
 * 그 구분은 폴링 판단에만 쓴다.
 */
export const CLAIM_STATUS_LABELS: Record<ClaimStatus, string> = {
  PENDING_SETTLEMENT: '결과 대기 중',
  CLAIMABLE: '수령 가능',
  ACCEPTED: '수령 처리 중',
  CLAIMING: '수령 처리 중',
  CLAIMED: '수령 완료',
  NOTHING_TO_CLAIM: '수령할 금액 없음',
}

/**
 * 색 규칙: 대기는 pending(황토) · 받을 수 있음은 info(파랑) · 끝남은 success(초록) ·
 * 받을 것 없음은 중립 회색.
 *
 * **`NOTHING_TO_CLAIM` 에 `failed`(빨강)를 쓰지 않는다.** 오류가 아니라 정상적인 결과다 —
 * 거절된 베팅이 빨강인 화면에서 미적중까지 빨강이면 둘이 같은 종류로 읽힌다.
 */
export const CLAIM_STATUS_STYLES: Record<ClaimStatus, string> = {
  PENDING_SETTLEMENT: 'bg-pending-bg text-pending',
  CLAIMABLE: 'bg-info-bg text-info',
  ACCEPTED: 'bg-pending-bg text-pending',
  CLAIMING: 'bg-pending-bg text-pending',
  CLAIMED: 'bg-success-bg text-success',
  NOTHING_TO_CLAIM: 'bg-n-50 text-n-500',
}
