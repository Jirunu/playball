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

/**
 * 한 번에 넣을 수 있는 최대 엔트리 수.
 *
 * 🔴 **서버의 `MAX_ENTRY_QUANTITY` 와 같은 값이어야 한다**
 * (`be/src/modules/raffle-events/dto/create-raffle-entry.request.dto.ts`). 넘으면 400 이다 —
 * 화면이 미리 막지 않으면 사용자는 차감 직전까지 갔다가 거절당한다 (S15P21A503-808).
 */
export const MAX_ENTRY_QUANTITY = 10_000

/**
 * 서버가 준 한계값을 읽는다. 정수 문자열이 아니면 `null` 이다.
 *
 * try/catch 로는 모자라다 — `BigInt('')` 는 던지지 않고 `0n` 이고, `BigInt('0x10')` 은 `16n`
 * 이다. **한계값은 표시가 아니라 판정에 쓰이므로** 조용히 다른 수가 되면 안 된다.
 * `bets/lib/betAmount.ts` 의 `toLimit`, `betting-events/lib/odds.ts` 의 `UNSIGNED_INTEGER`
 * 와 같은 판단이다 (S15P21A503-435).
 */
function toLimit(value: string): bigint | null {
  return /^\d+$/.test(value) ? BigInt(value) : null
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
export type EntryInvalidCode =
  | 'EMPTY'
  | 'FORMAT'
  | 'TOO_SMALL'
  | 'TOO_LARGE'
  | 'INSUFFICIENT'
  /** 서버가 준 단가·잔액을 정수로 읽을 수 없다. 입력이 아니라 **응답**의 문제다. */
  | 'UNREADABLE'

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
    return { kind: 'INVALID', code: 'EMPTY', reason: '넣을 응모권 수를 입력해 주세요.' }
  }

  // 숫자만 받는다. 음수 기호·소수점·쉼표를 여기서 함께 걸러낸다. 입력값은 정규식을 통과한
  // 뒤에만 BigInt 로 넘어간다. 한계값은 아래에서 따로 본다.
  if (!/^\d+$/.test(trimmed)) {
    return {
      kind: 'INVALID',
      code: 'FORMAT',
      reason: '1 이상의 정수만 입력해 주세요. 소수점과 쉼표는 쓸 수 없어요.',
    }
  }

  const quantity = BigInt(trimmed)

  if (quantity < 1n) {
    return { kind: 'INVALID', code: 'TOO_SMALL', reason: '응모권은 1장부터 넣을 수 있어요.' }
  }

  /*
    서버가 정한 상한을 화면에서도 본다. 전에는 안전 정수(`Number.MAX_SAFE_INTEGER`)만
    봤는데, 그 사이 구간이 전부 **서버 400** 이었다 — 잔액이 넉넉하면 화면을 통과해 요청이
    나갔다. 1만은 안전 정수 훨씬 아래라 `Number()` 변환 걱정도 함께 사라진다.

    잔액 검사보다 **먼저** 본다. **형식 오류를 잔액 부족으로 말하지 않으려는** 것이고,
    문구가 상한을 밝혀야 사용자가 얼마로 줄일지 안다.
  */
  if (quantity > BigInt(MAX_ENTRY_QUANTITY)) {
    return {
      kind: 'INVALID',
      code: 'TOO_LARGE',
      reason: `한 번에 ${format(BigInt(MAX_ENTRY_QUANTITY))}장까지 넣을 수 있어요.`,
    }
  }

  /*
    ⚠️ **단가와 잔액은 서버에서 온다.** 입력값과 달리 이 함수가 검증한 적이 없다.
    둘 중 하나라도 읽을 수 없으면 곱셈도 비교도 성립하지 않으므로 **통과시키지 않는다** —
    여기서 VALID 를 내주면 화면이 "넣을 수 있다" 고 안내한 뒤 서버가 거절한다.
    `INSUFFICIENT` 로 뭉치지 않는다. 그 코드는 재시도 분기에 쓰이는데(S15P21A503-378),
    잔액이 모자란 것과 잔액을 못 읽은 것은 다른 상황이다.
  */
  const entryPrice = toLimit(limits.entryPrice)
  const mileageBalance = toLimit(limits.mileageBalance)

  if (entryPrice === null || mileageBalance === null) {
    return {
      kind: 'INVALID',
      code: 'UNREADABLE',
      reason: '응모 조건을 확인할 수 없어요. 새로고침 후 다시 시도해 주세요.',
    }
  }

  const cost = quantity * entryPrice

  if (cost > mileageBalance) {
    return {
      kind: 'INVALID',
      code: 'INSUFFICIENT',
      reason: `보유 마일리지가 ${format(mileageBalance)} M 이에요. ${format(cost)} M 이 필요해요.`,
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
  const mileageBalance = toLimit(limits.mileageBalance)
  const entryPrice = toLimit(limits.entryPrice)

  // 읽을 수 없으면 입력창을 막지 않는다. 막아 버리면 값 하나를 못 읽은 것 때문에
  // 사용자가 아무것도 못 하게 되고, 실제 판정은 어차피 checkEntryQuantity 가 한다.
  if (mileageBalance === null || entryPrice === null) return true

  return mileageBalance >= entryPrice
}

/**
 * 입력과 무관하게 **미리 보여줄** 차감액. 검증을 통과하지 못한 값에도 쓴다.
 *
 * 화면이 *"1개 = 100 M"* 처럼 안내할 때 쓰는 자리다. 검증 결과의 `cost` 와 달리 **잔액을
 * 보지 않는다** — 얼마가 드는지는 살 수 있는지와 별개다.
 */
export function entryCost(entryPrice: string, quantity: number): string {
  const price = toLimit(entryPrice)

  // 미리보기 자리다. 읽을 수 없으면 빈 문자열을 돌려주고 화면이 그 칸을 비운다 —
  // 안내 문구 하나 때문에 던져서 화면을 폴백으로 보낼 이유가 없다.
  if (price === null || !Number.isSafeInteger(quantity) || quantity < 0) return ''

  return (price * BigInt(quantity)).toString()
}
