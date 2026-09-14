/**
 * 인출 금액 검증·표시. 아무것도 import 하지 않는 순수함수만 둔다(상수 제외).
 *
 * `bets` 의 `checkBetAmount` 와 모양이 같다 — **상한을 인자로 받는다.** 충전은 상수 하한·상한
 * 이지만, 인출의 상한은 **보유 잔액**이라 화면이 값을 들고 온다.
 */

/**
 * 한 번에 인출할 수 있는 하한.
 *
 * ⚠️ **화면 전용 정책값이다.** 서버는 `amount > 0` 과 잔액만 보고(S15P21A503-199 결과 문서
 * §5-4 "인출 한도가 없다"), 컨트랙트도 `InvalidAmount` 뿐이다. 정책이 정해지거나 바뀌면
 * **이 한 줄만 고친다** — 검증 사유와 화면 안내가 모두 이 값을 읽는다.
 *
 * 상한 상수는 두지 않는다. 인출에는 잔액이라는 진짜 상한이 있어서 임의값을 만들 이유가 없다.
 */
export const WITHDRAW_AMOUNT_MIN = '10000'

/**
 * 표시용 천 단위 구분.
 *
 * 검증을 통과한 값과 상수만 들어오는 자리도 있지만 **서버가 준 잔액이 그대로 오는 자리도
 * 있다**(`WithdrawPage`·`WithdrawConfirmPage` 의 인출 가능액). 읽을 수 없으면 **원본을 그대로
 * 보여준다** — 여기서 던지면 인출 화면이 통째로 폴백으로 바뀐다(`auth/MyProfilePage` 와 같은 판단).
 */
export function formatPoint(value: string): string {
  try {
    return BigInt(value).toLocaleString('ko-KR')
  } catch {
    return value
  }
}

export type WithdrawAmountCheck =
  { kind: 'VALID'; amount: string } | { kind: 'INVALID'; reason: string }

/**
 * 인출 신청 금액이 쓸 만한 값인지 본다.
 *
 * 검사 순서가 안내 문구의 우선순위다 — 잔액을 먼저 보면 "10,000 P 부터" 를 알려줄 기회 없이
 * "인출 가능액을 넘을 수 없습니다" 가 먼저 나온다. **정책(하한)을 먼저, 내 사정(잔액)을 나중에.**
 *
 * 비교는 전부 `BigInt` 다. 포인트는 체인 값이라 자바스크립트 안전 정수를 넘을 수 있고,
 * `Number()` 를 한 번 거치면 조용히 값이 틀어진다.
 *
 * `available` 과 **정확히 같은 금액은 통과한다.** 백엔드 e2e 가 그 경계를 보장한다
 * (S15P21A503-199 결과 문서 §3 — "잔액과 정확히 같은 금액은 통과 / 1 큰 금액은 422").
 */
export function checkWithdrawAmount(raw: string, available: string): WithdrawAmountCheck {
  const trimmed = raw.trim()

  if (trimmed === '') {
    return { kind: 'INVALID', reason: '인출할 금액을 입력해 주세요.' }
  }

  // 숫자만 받는다. 음수 기호·소수점·쉼표를 여기서 함께 걸러낸다. 정규식을 통과한 뒤에만
  // BigInt 를 부르므로 BigInt 가 던지는 경로가 없다.
  if (!/^\d+$/.test(trimmed)) {
    return { kind: 'INVALID', reason: '숫자만 입력해 주세요. 소수점과 쉼표는 쓸 수 없습니다.' }
  }

  const amount = BigInt(trimmed)

  if (amount < BigInt(WITHDRAW_AMOUNT_MIN)) {
    return {
      kind: 'INVALID',
      reason: `최소 ${formatPoint(WITHDRAW_AMOUNT_MIN)} P 부터 인출할 수 있습니다.`,
    }
  }

  if (amount > BigInt(available)) {
    return {
      kind: 'INVALID',
      reason: `인출 가능액이 ${formatPoint(available)} P 입니다. 그보다 많이 인출할 수 없습니다.`,
    }
  }

  // 문자열로 되돌린다. "010000" 을 "10000" 으로 정규화해 쿼리·요청에 실리는 값과 화면 표시를
  // 맞춘다. 백엔드도 앞자리 0 을 400 으로 막는다(`/^[1-9][0-9]*$/`).
  return { kind: 'VALID', amount: amount.toString() }
}

/** 잔액이 하한에 못 미치면 어떤 금액도 통과할 수 없다. 그때는 입력창을 내주지 않는다. */
export function canWithdrawAtAll(available: string): boolean {
  return BigInt(available) >= BigInt(WITHDRAW_AMOUNT_MIN)
}
