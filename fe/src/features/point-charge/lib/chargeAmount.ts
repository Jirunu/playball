import {
  CHARGE_AMOUNT_MAX,
  CHARGE_AMOUNT_MIN,
  CHARGE_AMOUNT_STEP,
} from '@/features/point-charge/model/types'

/**
 * 금액 표시·검증. 아무것도 import 하지 않는 순수 함수만 둔다(상수 제외).
 *
 * S15P21A503-286 에서는 소비자가 충전 화면 하나뿐이라 컴포넌트 안에 있었다. 확인 화면이
 * 두 번째 소비자가 되면서 여기로 옮겼다 — 쿼리 문자열은 사용자가 고칠 수 있어서
 * (`?amount=abc`) 확인 화면도 같은 규칙으로 다시 검증해야 하기 때문이다.
 */

/**
 * 표시용 천 단위 구분.
 *
 * 검증을 통과한 값과 상수만 들어오는 자리도 있지만 **쿼리 문자열과 서버 값이 그대로 오는
 * 자리도 있다.** 읽을 수 없으면 **원본을 그대로 보여준다** — 여기서 던지면 충전 화면이 통째로
 * 폴백으로 바뀐다(`auth/MyProfilePage` 와 같은 판단).
 */
export function formatAmount(value: string): string {
  try {
    return BigInt(value).toLocaleString('ko-KR')
  } catch {
    return value
  }
}

export type AmountCheck = { kind: 'VALID'; amount: string } | { kind: 'INVALID'; reason: string }

export function checkAmount(raw: string): AmountCheck {
  const trimmed = raw.trim()

  if (trimmed === '') {
    return { kind: 'INVALID', reason: '충전할 금액을 입력해 주세요.' }
  }

  // 숫자만 받는다. 음수 기호·소수점·쉼표를 여기서 함께 걸러낸다. 정규식을 통과한 뒤에만
  // BigInt 를 부르므로 BigInt 가 던지는 경로가 없다.
  if (!/^\d+$/.test(trimmed)) {
    return { kind: 'INVALID', reason: '숫자만 입력해 주세요. 소수점과 쉼표는 쓸 수 없습니다.' }
  }

  const amount = BigInt(trimmed)

  if (amount < BigInt(CHARGE_AMOUNT_MIN)) {
    return {
      kind: 'INVALID',
      reason: `최소 ${formatAmount(CHARGE_AMOUNT_MIN)} P 부터 충전할 수 있습니다.`,
    }
  }

  if (amount > BigInt(CHARGE_AMOUNT_MAX)) {
    return {
      kind: 'INVALID',
      reason: `한 번에 최대 ${formatAmount(CHARGE_AMOUNT_MAX)} P 까지 충전할 수 있습니다.`,
    }
  }

  /*
    만 단위만 받는다 (S15P21A503-666).

    충전 화면에는 **직접 입력칸이 없고** 프리셋 버튼 누적으로만 금액을 만들므로, 그쪽에서는
    이 검사에 걸릴 값이 애초에 생기지 않는다. 이 줄이 필요한 자리는 **확인 화면**이다 —
    쿼리 문자열로 금액을 받아(`?amount=15000`) 사용자가 주소창에서 직접 고칠 수 있다.
  */
  if (amount % BigInt(CHARGE_AMOUNT_STEP) !== 0n) {
    return {
      kind: 'INVALID',
      reason: `${formatAmount(CHARGE_AMOUNT_STEP)} P 단위로만 충전할 수 있습니다.`,
    }
  }

  // 문자열로 되돌린다. "010000" 을 "10000" 으로 정규화해 쿼리·요청에 실리는 값과 화면 표시를
  // 맞춘다. 백엔드도 앞자리 0 을 400 으로 막는다(`/^[1-9][0-9]*$/`).
  return { kind: 'VALID', amount: amount.toString() }
}
