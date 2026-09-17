import { remainingTime } from '@/app/datetime'

/**
 * `remainingTime` 이 1분 미만에 주는 기간 문자열 (`app/datetime.ts`).
 *
 * `약 1분 미만 뒤 …` 는 말이 되지 않아 지난 것과 같은 문구로 묶는다. 두 경우 모두 사용자가
 * 할 일은 같다 — 조금 더 기다리는 것이다.
 */
const UNDER_A_MINUTE = '1분 미만'

const SOON = '곧 자동으로 돌아옵니다'

/**
 * 묶인 인출액의 회수 예정 안내 (S15P21A503-709).
 *
 * 인출을 접수하면 금액이 곧바로 묶이는데(차감이 아니라 예약), 배출기가 아직 집어가지 않은
 * 동안 화면이 말해 주는 것은 `처리 중` 뿐이다. `recoverBy` 는 **늦어도 언제 풀리는지**를
 * 말해 주는 유일한 값이다.
 *
 * 규칙 셋:
 *
 * - **값이 없으면 아무것도 그리지 않는다.** `null` 은 "안 돌아온다" 가 아니라 자동 회수
 *   대상이 아니라는 뜻이라, 여기서 문장을 만들면 없는 약속을 지어내게 된다
 * - **지났다고 실패로 단정하지 않는다.** 배출기 주기만큼 늦을 수 있다
 * - **못 읽는 시각으로 문장을 만들지 않는다.** 안내가 없는 편이 틀린 안내보다 낫다
 *
 * `now` 를 인자로 받는다 — 이 함수가 `Date.now()` 를 직접 부르면 언제 다시 그릴지를 여기서
 * 정하게 되고, 같은 화면의 두 자리가 미세하게 어긋난다 (`remainingTime` 과 같은 규칙).
 */
export function recoverNotice(recoverBy: string | null | undefined, now: number): string | null {
  if (recoverBy === null || recoverBy === undefined) return null

  const left = remainingTime(recoverBy, now)
  if (left.kind === 'unreadable') return null
  if (left.kind === 'closed' || left.duration === UNDER_A_MINUTE) return SOON

  return `약 ${left.duration} 뒤 자동으로 돌아옵니다`
}
