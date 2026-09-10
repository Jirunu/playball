/**
 * 응모 엔트리 수 검증과 차감액 계산. 아무것도 import 하지 않는 순수함수만 둔다.
 *
 * `point-withdrawal` 의 `checkWithdrawAmount` 와 모양이 같다 — **한계값을 인자로 받는다.**
 * 다만 검증하는 값이 다르다: 인출은 **금액**을 받지만 응모는 **엔트리 수**를 받고, 차감액은
 * `entryPrice × quantity` 로 **파생된다.** 그래서 통과 결과가 두 값이다.
 *
 * 🔴 **`entryPrice` 를 `number` 로 바꾸지 않는다.** 마일리지는 정수 문자열로 오고, 곱셈까지
 * 하면 자바스크립트 안전 정수를 넘길 수 있다. `BigInt` 로 계산하고 문자열로 되돌린다.
 */

/** 표시용 천 단위 구분. 검증을 통과한 정수 문자열만 들어온다. */
function format(value: bigint): string {
  return value.toLocaleString('ko-KR')
}

/** 이벤트가 정한 단가와 내 잔액. 둘 다 정수 문자열이다. */
export type EntryLimits = {
  /** 1엔트리당 차감 마일리지. */
  entryPrice: string
  /** 보유 마일리지. */
  mileageBalance: string
}

/**
 * 통과하지 못한 이유. **문구가 아니라 코드로 가른다.**
 *
 * `INSUFFICIENT` 만 다른 취급을 받는 자리가 있어서다 — 실패한 투입을 **재시도**할 때는
 * 잔액이 모자라 보여도 막으면 안 된다. 서버가 멱등 선조회를 차감보다 먼저 하므로, 앞선
 * 시도가 이미 성공했다면 잔액이 0 이어도 같은 결과가 돌아온다(S15P21A503-378).
 * 문구를 비교해서 가르면 문구를 다듬는 순간 그 분기가 조용히 깨진다.
 */
export type EntryInvalidCode = 'EMPTY' | 'FORMAT' | 'TOO_SMALL' | 'TOO_LARGE' | 'INSUFFICIENT'

export type EntryCheck =
  /** `quantity` 는 정규화된 수, `cost` 는 차감될 마일리지(정수 문자열)다. */
  | { kind: 'VALID'; quantity: number; cost: string }
  | { kind: 'INVALID'; code: EntryInvalidCode; reason: string }

/**
 * 넣을 엔트리 수가 쓸 만한 값인지 본다.
 *
 * 검사 순서가 곧 안내 문구의 우선순위다 — 잔액을 먼저 보면 *"1개 이상"* 을 알려줄 기회 없이
 * *"마일리지가 부족합니다"* 가 먼저 나온다. **입력 형식을 먼저, 내 사정(잔액)을 나중에.**
 *
 * ⚠️ **여기서 통과했다고 응모가 되는 것은 아니다.** 기간·중복 판정은 서버가 한다(409).
 * 이 함수는 *"보낼 만한 값인가"* 까지만 답한다.
 *
 * @param raw 입력창의 값 그대로
 * @param limits 이벤트 단가와 내 잔액
 */
export function checkEntryQuantity(raw: string, limits: EntryLimits): EntryCheck {
  const trimmed = raw.trim()

  if (trimmed === '') {
    return { kind: 'INVALID', code: 'EMPTY', reason: '넣을 엔트리 수를 입력해 주세요.' }
  }

  // 숫자만 받는다. 음수 기호·소수점·쉼표를 여기서 함께 걸러낸다. 정규식을 통과한 뒤에만
  // BigInt 를 부르므로 BigInt 가 던지는 경로가 없다.
  if (!/^\d+$/.test(trimmed)) {
    return {
      kind: 'INVALID',
      code: 'FORMAT',
      reason: '1 이상의 정수만 입력해 주세요. 소수점과 쉼표는 쓸 수 없습니다.',
    }
  }

  const quantity = BigInt(trimmed)

  if (quantity < 1n) {
    return { kind: 'INVALID', code: 'TOO_SMALL', reason: '엔트리는 1개 이상부터 넣을 수 있습니다.' }
  }

  /*
    엔트리 수는 요청 본문에서 `number` 다(`CreateRaffleEntryRequest.quantity`). 안전 정수를
    넘는 값을 `Number()` 로 바꾸면 조용히 다른 수가 되므로, 그 전에 막는다. 잔액 검사에
    걸릴 값이지만 **형식 오류를 잔액 부족으로 말하지 않으려고** 여기서 가른다.
  */
  if (quantity > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { kind: 'INVALID', code: 'TOO_LARGE', reason: '한 번에 넣을 수 있는 수를 넘었습니다.' }
  }

  const cost = quantity * BigInt(limits.entryPrice)

  if (cost > BigInt(limits.mileageBalance)) {
    return {
      kind: 'INVALID',
      code: 'INSUFFICIENT',
      reason: `보유 마일리지가 ${format(BigInt(limits.mileageBalance))} M 입니다. ${format(cost)} M 이 필요합니다.`,
    }
  }

  return { kind: 'VALID', quantity: Number(quantity), cost: cost.toString() }
}

/**
 * 이 잔액으로 1엔트리라도 넣을 수 있는가.
 *
 * 못 넣으면 입력창을 내줄 이유가 없다 — 무엇을 넣어도 같은 사유로 막힌다.
 * (`canWithdrawAtAll` 과 같은 판단.)
 */
export function canEnterAtAll(limits: EntryLimits): boolean {
  return BigInt(limits.mileageBalance) >= BigInt(limits.entryPrice)
}

/**
 * 입력과 무관하게 **미리 보여줄** 차감액. 검증을 통과하지 못한 값에도 쓴다.
 *
 * 화면이 *"1개 = 100 M"* 처럼 안내할 때 쓰는 자리다. 검증 결과의 `cost` 와 달리 **잔액을
 * 보지 않는다** — 얼마가 드는지는 살 수 있는지와 별개다.
 */
export function entryCost(entryPrice: string, quantity: number): string {
  return (BigInt(entryPrice) * BigInt(quantity)).toString()
}
