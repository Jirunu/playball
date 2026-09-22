/**
 * 정산 결과를 화면이 쓰는 종류로 옮긴다 (S15P21A503-824).
 *
 * **목록 카드와 상세가 이 함수 하나를 본다.** 두 화면이 각자 `winningOptionIndex` 를
 * 해석하면 같은 경기가 한쪽에서는 `무승부`, 다른 쪽에서는 아무것도 아닌 것으로 읽힐 수
 * 있다 — 내 참가 내역과 수령 화면이 같은 이유로 판정을 한 곳에 모았다(S15P21A503-659).
 */
import { NO_WINNER_OPTION_INDEX } from '@app/shared'

import type {
  BettingEventOption,
  BettingEventStatus,
} from '@/features/betting-events/model/types'

/**
 * 화면이 그릴 수 있는 결과 세 가지.
 *
 * `none` 에 **정산 전 · 취소 · 칸 없음 · 모르는 번호**가 전부 들어간다. 화면에서 셋의
 * 결과가 같기 때문이다 — 아무것도 안 그린다. 종류를 더 잘게 나누면 쓰는 쪽이 같은
 * 분기를 네 번 적게 된다.
 */
export type SettlementResult =
  | { kind: 'none' }
  /** 무승부. 결과는 나왔고 적중자가 없다. */
  | { kind: 'noWinner' }
  | {
      kind: 'winner'
      /** 이긴 선택지. 라벨은 API 가 준 값 그대로다(관리자 자유 입력일 수 있다). */
      option: BettingEventOption
      /**
       * `options` 배열에서의 자리. **`optionIndex` 가 아니라 자리**다 — 목록 카드가
       * 왼쪽·오른쪽 어느 쪽에 표시를 붙일지 정하는 데 쓴다. 자동 생성분은 둘이 같지만
       * (`0` 이 원정, `1` 이 홈) 그 규칙에 기대지 않는다.
       */
      position: number
    }

const NONE: SettlementResult = { kind: 'none' }

/**
 * 결과를 판정한다.
 *
 * 🔴 **`status` 를 함께 본다.** 값이 있으면 `SETTLED` 라는 것이 BE 계약이지만
 * (`betting-events-page.response.dto.ts`), 어긋난 응답에서 `취소` 뱃지 옆에 `승리` 가
 * 붙는 모순을 만들지 않는다.
 *
 * 🔴 **모르는 번호를 무승부로 뭉개지 않는다.** 무승부는 `NO_WINNER_OPTION_INDEX` 하나로만
 * 판정한다. `options` 에 없는 다른 번호가 오면 `none` 이다 — 데이터가 어긋난 것을
 * *"무승부였다"* 는 거짓 사실로 사용자에게 전달하느니 아무 말도 안 하는 편이 낫다.
 * 같은 이유로 `255번 선택지 승리` 같은 문구도 나올 수 없다.
 */
export function settlementResultOf(
  status: BettingEventStatus,
  winningOptionIndex: number | null | undefined,
  options: BettingEventOption[],
): SettlementResult {
  if (status !== 'SETTLED') return NONE
  if (winningOptionIndex === null || winningOptionIndex === undefined) return NONE
  if (winningOptionIndex === NO_WINNER_OPTION_INDEX) return { kind: 'noWinner' }

  const position = options.findIndex((option) => option.optionIndex === winningOptionIndex)
  const option = options[position]
  if (option === undefined) return NONE

  return { kind: 'winner', option, position }
}
